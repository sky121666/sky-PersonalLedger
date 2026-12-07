package service

import (
	"encoding/hex"
	"encoding/json"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
	"gorm.io/gorm"
)

const budgetNetBackupVersion = "2.11"

type backupBudgetRevision struct {
	ID               string       `json:"id"`
	UserID           uint         `json:"user_id"`
	BudgetID         string       `json:"budget_id"`
	Revision         uint64       `json:"revision"`
	EffectiveMonth   string       `json:"effective_month"`
	LegacyTrialMonth string       `json:"legacy_trial_month"`
	Amount           money.Amount `json:"amount"`
	AlertThreshold   int          `json:"alert_threshold"`
	IsActive         bool         `json:"is_active"`
	CreatedAt        time.Time    `json:"created_at"`
}

type backupNetWorthDecision struct {
	ID                    string    `json:"id"`
	UserID                uint      `json:"user_id"`
	SourceType            string    `json:"source_type"`
	SourceID              string    `json:"source_id"`
	Revision              uint64    `json:"revision"`
	SourceRevision        string    `json:"source_revision"`
	Decision              string    `json:"decision"`
	RepresentedByType     string    `json:"represented_by_type"`
	RepresentedByID       string    `json:"represented_by_id"`
	RepresentedByRevision string    `json:"represented_by_revision"`
	CreatedAt             time.Time `json:"created_at"`
}

type backupV211 struct {
	backupV210
	BudgetRevisions   []backupBudgetRevision   `json:"budget_revisions"`
	NetWorthDecisions []backupNetWorthDecision `json:"net_worth_decisions"`
}

func encodeBackupBudgetRevision(row model.BudgetRevision) backupBudgetRevision {
	return backupBudgetRevision{
		ID: row.ID, UserID: row.UserID, BudgetID: row.BudgetID, Revision: row.Revision,
		EffectiveMonth: row.EffectiveMonth, LegacyTrialMonth: row.LegacyTrialMonth, Amount: row.Amount, AlertThreshold: row.AlertThreshold,
		IsActive: row.IsActive, CreatedAt: row.CreatedAt,
	}
}

func decodeBackupBudgetRevision(row backupBudgetRevision) model.BudgetRevision {
	return model.BudgetRevision{
		ID: row.ID, UserID: row.UserID, BudgetID: row.BudgetID, Revision: row.Revision,
		EffectiveMonth: row.EffectiveMonth, LegacyTrialMonth: row.LegacyTrialMonth, Amount: row.Amount, AlertThreshold: row.AlertThreshold,
		IsActive: row.IsActive, CreatedAt: row.CreatedAt,
	}
}

func encodeBackupNetWorthDecision(row model.NetWorthDecision) backupNetWorthDecision {
	return backupNetWorthDecision{
		ID: row.ID, UserID: row.UserID, SourceType: row.SourceType, SourceID: row.SourceID,
		Revision: row.Revision, SourceRevision: row.SourceRevision, Decision: row.Decision,
		RepresentedByType: row.RepresentedByType, RepresentedByID: row.RepresentedByID,
		RepresentedByRevision: row.RepresentedByRevision, CreatedAt: row.CreatedAt,
	}
}

func decodeBackupNetWorthDecision(row backupNetWorthDecision) model.NetWorthDecision {
	return model.NetWorthDecision{
		ID: row.ID, UserID: row.UserID, SourceType: row.SourceType, SourceID: row.SourceID,
		Revision: row.Revision, SourceRevision: row.SourceRevision, Decision: row.Decision,
		RepresentedByType: row.RepresentedByType, RepresentedByID: row.RepresentedByID,
		RepresentedByRevision: row.RepresentedByRevision, CreatedAt: row.CreatedAt,
	}
}

func captureBackup211Facts(tx *gorm.DB, userID uint, backup *FullBackupData) error {
	if err := tx.Where("user_id = ?", userID).Order("budget_id ASC, revision ASC, id ASC").
		Find(&backup.BudgetRevisions).Error; err != nil {
		return err
	}
	return tx.Where("user_id = ?", userID).Order("source_type ASC, source_id ASC, revision ASC, id ASC").
		Find(&backup.NetWorthDecisions).Error
}

func hasBackup211Facts(backup *FullBackupData) bool {
	return len(backup.BudgetRevisions) != 0 || len(backup.NetWorthDecisions) != 0
}

func validBackup211ID(id string) bool {
	return id != "" && len(id) <= 36 && strings.TrimSpace(id) == id
}

func validBackup211Hash(value string) bool {
	raw, err := hex.DecodeString(value)
	return err == nil && len(raw) == 32 && hex.EncodeToString(raw) == value
}

// These two new collections have a closed wire schema. Inspect tokens before
// decoding so case folding, duplicate keys and money rounding cannot lose facts.
func scanBackup211Row(decoder *json.Decoder, collection string) error {
	fields := map[string]string{
		"id": "string", "user_id": "uint", "revision": "uint", "created_at": "string",
	}
	switch collection {
	case "budget_revisions":
		for _, key := range []string{"budget_id", "effective_month", "legacy_trial_month"} {
			fields[key] = "string"
		}
		fields["amount"], fields["alert_threshold"], fields["is_active"] = "money", "int", "bool"
	case "net_worth_decisions":
		for _, key := range []string{"source_type", "source_id", "source_revision", "decision",
			"represented_by_type", "represented_by_id", "represented_by_revision"} {
			fields[key] = "string"
		}
	default:
		return fmt.Errorf("unsupported fact collection %s", collection)
	}
	opening, err := decoder.Token()
	if err != nil {
		return err
	}
	if opening != json.Delim('{') {
		return fmt.Errorf("%s rows must be objects", collection)
	}
	seen := make(map[string]bool, len(fields))
	for decoder.More() {
		token, err := decoder.Token()
		if err != nil {
			return err
		}
		key, ok := token.(string)
		kind, known := fields[key]
		if !ok || !known || seen[key] {
			return fmt.Errorf("%s has an unknown, non-canonical or duplicate field %q", collection, key)
		}
		seen[key] = true
		value, err := decoder.Token()
		if err != nil {
			return err
		}
		valid := false
		switch kind {
		case "string":
			_, valid = value.(string)
		case "bool":
			_, valid = value.(bool)
		case "uint", "int":
			if number, ok := value.(json.Number); ok {
				if kind == "uint" {
					_, err = strconv.ParseUint(number.String(), 10, 64)
				} else {
					_, err = number.Int64()
				}
				valid = err == nil
			}
		case "money":
			valid = exactBackup211JSONMoney(value)
		}
		if !valid {
			return fmt.Errorf("%s.%s must be an explicit %s value", collection, key, kind)
		}
	}
	closing, err := decoder.Token()
	if err != nil {
		return err
	}
	if closing != json.Delim('}') {
		return fmt.Errorf("invalid %s row", collection)
	}
	for key := range fields {
		if !seen[key] {
			return fmt.Errorf("%s rows require an explicit %s", collection, key)
		}
	}
	return nil
}

func exactBackup211JSONMoney(value any) bool {
	number, ok := value.(json.Number)
	if !ok || !exactBackupSpendingJSONMoney(value) {
		return false
	}
	cents, err := money.CentsFromDecimalString(number.String())
	if err != nil {
		return false
	}
	var amount money.Amount
	// A valid decimal can still lose a cent in the shared float representation.
	// Compare the original integer cents to the value SQL persistence will use.
	return json.Unmarshal([]byte(number.String()), &amount) == nil && amount.Cents() == cents
}

// Revisions are complete histories, not just the latest row of each scope.
func validateBackup211RevisionChains(scopes map[string][]uint64) error {
	for scope, revisions := range scopes {
		sort.Slice(revisions, func(i, j int) bool { return revisions[i] < revisions[j] })
		for i, revision := range revisions {
			if revision != uint64(i)+1 {
				return invalidBackupJSON(fmt.Errorf("incomplete or duplicate revision history for %s", scope))
			}
		}
	}
	return nil
}

func validateBackup211Facts(backup *FullBackupData) error {
	if backup.Version != budgetNetBackupVersion {
		if hasBackup211Facts(backup) {
			return invalidBackupJSON(fmt.Errorf("budget or net worth facts require backup version %s", budgetNetBackupVersion))
		}
		return nil
	}
	if hasBackup211Facts(backup) && backup.SourceUserID == 0 {
		return invalidBackupJSON(fmt.Errorf("new financial facts require an explicit owner"))
	}
	budgets := make(map[string]model.Budget, len(backup.Budgets))
	for _, budget := range backup.Budgets {
		budgets[budget.ID] = budget
	}
	ids := map[string]bool{}
	scopes := map[string][]uint64{}
	for i, row := range backup.BudgetRevisions {
		parent, exists := budgets[row.BudgetID]
		month, err := time.Parse("2006-01", row.EffectiveMonth)
		if !validBackup211ID(row.ID) || ids[row.ID] || row.UserID != backup.SourceUserID ||
			!exists || parent.UserID != row.UserID || row.CreatedAt.IsZero() ||
			err != nil || month.Format("2006-01") != row.EffectiveMonth ||
			!exactBackupSpendingMoney(row.Amount) || row.IsActive && row.Amount.Cents() == 0 ||
			row.AlertThreshold < 1 || row.AlertThreshold > 100 {
			return invalidBackupJSON(fmt.Errorf("budget_revisions[%d] has invalid facts, ownership or references", i))
		}
		if row.LegacyTrialMonth != "" && (row.Revision != 1 || row.LegacyTrialMonth != month.AddDate(0, -1, 0).Format("2006-01")) {
			return invalidBackupJSON(fmt.Errorf("budget_revisions[%d] has invalid legacy trial evidence", i))
		}
		ids[row.ID] = true
		scopes[row.BudgetID] = append(scopes[row.BudgetID], row.Revision)
	}
	if err := validateBackup211RevisionChains(scopes); err != nil {
		return err
	}
	sourceTables := map[string]string{
		model.NetWorthSourceAccount: "accounts", model.NetWorthSourceLending: "lendings",
		model.NetWorthSourcePlan: "debt_plans", model.NetWorthSourceReminder: "reminders",
	}
	ids, scopes = map[string]bool{}, map[string][]uint64{}
	for i, row := range backup.NetWorthDecisions {
		if !validBackup211ID(row.ID) || ids[row.ID] || row.UserID != backup.SourceUserID ||
			row.SourceType == model.NetWorthSourceAccount || !validBackup211ID(row.SourceID) ||
			sourceTables[row.SourceType] == "" || !validBackup211Hash(row.SourceRevision) || row.CreatedAt.IsZero() {
			return invalidBackupJSON(fmt.Errorf("net_worth_decisions[%d] has invalid facts, ownership or source", i))
		}
		switch row.Decision {
		case model.NetWorthPending, model.NetWorthInclude:
			if row.RepresentedByType != "" || row.RepresentedByID != "" || row.RepresentedByRevision != "" {
				return invalidBackupJSON(fmt.Errorf("net_worth_decisions[%d] has unexpected representation evidence", i))
			}
		case model.NetWorthRepresented:
			if sourceTables[row.RepresentedByType] == "" || !validBackup211ID(row.RepresentedByID) || !validBackup211Hash(row.RepresentedByRevision) ||
				(row.SourceType == row.RepresentedByType && row.SourceID == row.RepresentedByID) {
				return invalidBackupJSON(fmt.Errorf("net_worth_decisions[%d] has invalid representation evidence", i))
			}
		default:
			return invalidBackupJSON(fmt.Errorf("net_worth_decisions[%d] has an unsupported decision", i))
		}
		ids[row.ID] = true
		key := row.SourceType + ":" + row.SourceID
		scopes[key] = append(scopes[key], row.Revision)
	}
	// Historical sources or canonical targets can be missing. Preserve their
	// opaque fingerprints; the current read model must keep those facts pending.
	return validateBackup211RevisionChains(scopes)
}

func rejectBackup211IDCollisions(tx *gorm.DB, userID uint, backup *FullBackupData) error {
	ids := map[string][]string{"budget_revisions": {}, "net_worth_decisions": {}}
	sourceTables := map[string]string{
		model.NetWorthSourceAccount: "accounts", model.NetWorthSourceLending: "lendings",
		model.NetWorthSourcePlan: "debt_plans", model.NetWorthSourceReminder: "reminders",
	}
	for _, row := range backup.BudgetRevisions {
		ids["budget_revisions"] = append(ids["budget_revisions"], row.ID)
	}
	for _, row := range backup.NetWorthDecisions {
		ids["net_worth_decisions"] = append(ids["net_worth_decisions"], row.ID)
		table := sourceTables[row.SourceType]
		ids[table] = append(ids[table], row.SourceID)
		if row.Decision == model.NetWorthRepresented {
			table = sourceTables[row.RepresentedByType]
			ids[table] = append(ids[table], row.RepresentedByID)
		}
	}
	for table, values := range ids {
		if err := rejectOtherOwnerReferences(tx, table, userID, values); err != nil {
			return err
		}
	}
	return nil
}

func clearBackup211FactsTx(tx *gorm.DB, userID uint) error {
	for _, row := range []any{&model.NetWorthDecision{}, &model.BudgetRevision{}} {
		if err := tx.Where("user_id = ?", userID).Delete(row).Error; err != nil {
			return err
		}
	}
	return nil
}

func restoreBackup211FactsTx(tx *gorm.DB, userID uint, backup *FullBackupData) error {
	for _, row := range backup.BudgetRevisions {
		row.UserID = userID
		if err := tx.Create(&row).Error; err != nil {
			return err
		}
	}
	for _, row := range backup.NetWorthDecisions {
		row.UserID = userID
		if err := tx.Create(&row).Error; err != nil {
			return err
		}
	}
	return nil
}
