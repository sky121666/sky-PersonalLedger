package service

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var (
	ErrNetWorthConflict = errors.New("net worth source or decision has changed")
	ErrNetWorthInvalid  = errors.New("invalid net worth declaration")
	ErrNetWorthMissing  = errors.New("net worth source not found")
)

type NetWorthService struct{ db *gorm.DB }

func NewNetWorthService(db *gorm.DB) *NetWorthService { return &NetWorthService{db: db} }

type NetWorthCandidate struct {
	SourceType             string        `json:"source_type"`
	SourceID               string        `json:"source_id"`
	SourceRevision         string        `json:"source_revision"`
	DecisionRevision       uint64        `json:"decision_revision"`
	Title                  string        `json:"title"`
	Side                   string        `json:"side"`
	Amount                 *money.Amount `json:"amount"`
	Deleted                bool          `json:"deleted"`
	CanInclude             bool          `json:"can_include"`
	Decision               string        `json:"decision"`
	PendingReason          string        `json:"pending_reason,omitempty"`
	RepresentedByType      string        `json:"represented_by_type,omitempty"`
	RepresentedByID        string        `json:"represented_by_id,omitempty"`
	RepresentationRevision string        `json:"representation_revision,omitempty"`
}

type NetWorthTarget struct {
	SourceType string       `json:"source_type"`
	SourceID   string       `json:"source_id"`
	Title      string       `json:"title"`
	Side       string       `json:"side"`
	Amount     money.Amount `json:"amount"`
	Revision   string       `json:"revision"`
}

type NetWorthResponse struct {
	ContractVersion       int                 `json:"contract_version"`
	Scope                 string              `json:"scope"`
	AsOf                  time.Time           `json:"as_of"`
	AccountAssets         money.Amount        `json:"account_assets"`
	AccountLiabilities    money.Amount        `json:"account_liabilities"`
	AccountNetAssets      money.Amount        `json:"account_net_assets"`
	ConfirmedReceivable   money.Amount        `json:"confirmed_receivable"`
	ConfirmedPayable      money.Amount        `json:"confirmed_payable"`
	ConfirmedNetWorth     money.Amount        `json:"confirmed_net_worth"`
	ExtendedNetWorth      *money.Amount       `json:"extended_net_worth"`
	Coverage              string              `json:"coverage"`
	PendingCount          int                 `json:"pending_count"`
	AccountComponentCount int                 `json:"account_component_count"`
	Candidates            []NetWorthCandidate `json:"candidates"`
	RepresentationTargets []NetWorthTarget    `json:"representation_targets"`
}

type NetWorthDecisionRequest struct {
	SourceType            string `json:"source_type"`
	SourceID              string `json:"source_id"`
	SourceRevision        string `json:"source_revision"`
	ExpectedRevision      uint64 `json:"expected_revision"`
	Decision              string `json:"decision"`
	RepresentedByType     string `json:"represented_by_type,omitempty"`
	RepresentedByID       string `json:"represented_by_id,omitempty"`
	RepresentedByRevision string `json:"represented_by_revision,omitempty"`
}

func (s *NetWorthService) GetCurrent(userID uint) (*NetWorthResponse, error) {
	var result *NetWorthResponse
	err := withConsistentReadSnapshot(s.db, func(snapshot *gorm.DB) error {
		var err error
		result, err = buildNetWorthCurrent(snapshot, userID)
		return err
	})
	return result, err
}

func (s *NetWorthService) AppendDecision(userID uint, req NetWorthDecisionRequest) (*NetWorthResponse, error) {
	if !validNetWorthSource(req.SourceType) || req.SourceID == "" || len(req.SourceID) > 36 ||
		len(req.SourceRevision) != 64 || req.ExpectedRevision == ^uint64(0) {
		return nil, ErrNetWorthInvalid
	}
	switch req.Decision {
	case model.NetWorthInclude, model.NetWorthPending:
		if req.RepresentedByType != "" || req.RepresentedByID != "" || req.RepresentedByRevision != "" {
			return nil, ErrNetWorthInvalid
		}
	case model.NetWorthRepresented:
		if req.RepresentedByType == "" || req.RepresentedByID == "" || len(req.RepresentedByID) > 36 ||
			len(req.RepresentedByRevision) != 64 {
			return nil, ErrNetWorthInvalid
		}
	default:
		return nil, ErrNetWorthInvalid
	}

	var result *NetWorthResponse
	err := financeWriteTransaction(s.db, func(txdb *gorm.DB) error {
		// Lock the source and canonical targets before checking their revisions.
		current, err := buildNetWorthCurrent(financeQueryForUpdate(txdb), userID)
		if err != nil {
			return err
		}
		var source *NetWorthCandidate
		for i := range current.Candidates {
			item := &current.Candidates[i]
			if item.SourceType == req.SourceType && item.SourceID == req.SourceID {
				source = item
				break
			}
		}
		if source == nil || source.PendingReason == "source_unavailable" {
			return ErrNetWorthMissing
		}
		if source.SourceRevision != req.SourceRevision {
			return ErrNetWorthConflict
		}
		if req.Decision == model.NetWorthInclude && !source.CanInclude {
			return ErrNetWorthInvalid
		}
		if req.Decision == model.NetWorthRepresented {
			if source.SourceType == req.RepresentedByType && source.SourceID == req.RepresentedByID {
				return ErrNetWorthInvalid
			}
			var target *NetWorthTarget
			for i := range current.RepresentationTargets {
				item := &current.RepresentationTargets[i]
				if item.SourceType == req.RepresentedByType && item.SourceID == req.RepresentedByID {
					target = item
					break
				}
			}
			// Only accounts and freshly included sources can be canonical targets.
			// This excludes pending targets, chains and cycles.
			if target == nil || target.Side != source.Side || source.Side == "" {
				return ErrNetWorthInvalid
			}
			if target.Revision != req.RepresentedByRevision {
				return ErrNetWorthConflict
			}
		}
		if source.DecisionRevision != req.ExpectedRevision {
			var latest model.NetWorthDecision
			err := txdb.Where("user_id = ? AND source_type = ? AND source_id = ?",
				userID, req.SourceType, req.SourceID).Order("revision DESC").First(&latest).Error
			if err != nil {
				return err
			}
			if latest.Revision == req.ExpectedRevision+1 && sameNetWorthDecision(latest, req) {
				result = current
				return nil
			}
			return ErrNetWorthConflict
		}
		row := model.NetWorthDecision{
			ID: uuid.NewString(), UserID: userID, SourceType: req.SourceType, SourceID: req.SourceID,
			Revision: req.ExpectedRevision + 1, SourceRevision: req.SourceRevision, Decision: req.Decision,
			RepresentedByType: req.RepresentedByType, RepresentedByID: req.RepresentedByID,
			RepresentedByRevision: req.RepresentedByRevision, CreatedAt: time.Now().UTC(),
		}
		insert := txdb.Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "user_id"}, {Name: "source_type"}, {Name: "source_id"}, {Name: "revision"}},
			DoNothing: true,
		}).Create(&row)
		if insert.Error != nil {
			return insert.Error
		}
		if insert.RowsAffected != 1 {
			return ErrNetWorthConflict
		}
		result, err = buildNetWorthCurrent(txdb, userID)
		return err
	})
	return result, err
}

func validNetWorthSource(kind string) bool {
	return kind == model.NetWorthSourceLending || kind == model.NetWorthSourcePlan || kind == model.NetWorthSourceReminder
}

func sameNetWorthDecision(row model.NetWorthDecision, req NetWorthDecisionRequest) bool {
	return row.SourceRevision == req.SourceRevision && row.Decision == req.Decision &&
		row.RepresentedByType == req.RepresentedByType && row.RepresentedByID == req.RepresentedByID &&
		row.RepresentedByRevision == req.RepresentedByRevision
}

func netWorthKey(kind, id string) string { return kind + ":" + id }

func netWorthDigest(value any) string {
	data, err := json.Marshal(value)
	if err != nil {
		return ""
	}
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func netWorthAmount(value money.Amount) *money.Amount {
	if !value.IsValid() || value < 0 {
		return nil
	}
	return &value
}

func buildNetWorthCurrent(db *gorm.DB, userID uint) (*NetWorthResponse, error) {
	db = db.Session(&gorm.Session{})
	value := &NetWorthResponse{
		ContractVersion: 1, Scope: "current_confirmed_financial", AsOf: time.Now().UTC(),
		Coverage: "complete", Candidates: []NetWorthCandidate{}, RepresentationTargets: []NetWorthTarget{},
	}
	accounts, err := loadExactAccountBalances(db, userID)
	if err != nil {
		if errors.Is(err, ErrAccountSummaryOverflow) {
			return nil, ErrNetWorthInvalid
		}
		return nil, err
	}
	debtAccountIDs := make(map[string]bool, len(accounts))
	seenSources := make(map[string]bool)
	for _, account := range accounts {
		debtAccountIDs[account.ID] = IsDebtAccount(account.Type)
		assets, liabilities := classifyAccountBalance(account.Type, account.CurrentBalance)
		value.AccountAssets, err = value.AccountAssets.AddChecked(assets)
		if err != nil {
			return nil, ErrNetWorthInvalid
		}
		value.AccountLiabilities, err = value.AccountLiabilities.AddChecked(liabilities)
		if err != nil {
			return nil, ErrNetWorthInvalid
		}
		side, amount := "asset", assets
		if liabilities > 0 || (IsDebtAccount(account.Type) && account.CurrentBalance >= 0) {
			side, amount = "liability", liabilities
		}
		value.RepresentationTargets = append(value.RepresentationTargets, NetWorthTarget{
			SourceType: model.NetWorthSourceAccount, SourceID: account.ID, Title: account.Name,
			Side: side, Amount: amount, Revision: netWorthAccountRevision(account),
		})
	}
	value.AccountNetAssets, err = value.AccountAssets.SubChecked(value.AccountLiabilities)
	if err != nil {
		return nil, ErrNetWorthInvalid
	}

	add := func(kind, id, title, side, revision string, amount *money.Amount, deleted, linkedUnavailable bool) {
		reason := "unconfirmed"
		if deleted {
			reason = "deleted_legacy"
		}
		if amount == nil {
			reason = "unknown_balance"
		}
		if linkedUnavailable {
			reason = "linked_account_unavailable"
		}
		value.Candidates = append(value.Candidates, NetWorthCandidate{
			SourceType: kind, SourceID: id, Title: title, Side: side, SourceRevision: revision, Amount: amount,
			Deleted: deleted, CanInclude: amount != nil && revision != "" && side != "" && !linkedUnavailable,
			Decision: model.NetWorthPending, PendingReason: reason,
		})
	}
	var lendings []struct {
		model.Lending
		ExactBalance money.ExactAmount `gorm:"column:exact_balance"`
	}
	if err := db.Model(&model.Lending{}).Unscoped().
		Select("lendings.*, lendings.current_balance_cents AS exact_balance").
		Where("user_id = ?", userID).Find(&lendings).Error; err != nil {
		return nil, err
	}
	for _, source := range lendings {
		row := source.Lending
		row.CurrentBalance = source.ExactBalance.Amount()
		seenSources[netWorthKey(model.NetWorthSourceLending, row.ID)] = true
		if row.CurrentBalance == 0 {
			continue
		}
		side := ""
		switch row.Type {
		case "lend_out":
			side = "asset"
		case "borrow_in":
			side = "liability"
		}
		revision := netWorthLendingRevision(row)
		// Lending.AccountID identifies cash settlement, never a duplicate claim.
		add(model.NetWorthSourceLending, row.ID, row.ContactName, side, revision, netWorthAmount(row.CurrentBalance), row.DeletedAt.Valid, false)
	}
	var plans []struct {
		model.DebtPlan
		ExactPrincipal money.ExactAmount `gorm:"column:exact_principal"`
		ExactInterest  money.ExactAmount `gorm:"column:exact_interest"`
	}
	if err := db.Model(&model.DebtPlan{}).
		Select("debt_plans.*, debt_plans.principal_balance_cents AS exact_principal, debt_plans.interest_balance_cents AS exact_interest").
		Where("user_id = ?", userID).Find(&plans).Error; err != nil {
		return nil, err
	}
	for _, source := range plans {
		row := source.DebtPlan
		row.PrincipalBalance, row.InterestBalance = source.ExactPrincipal.Amount(), source.ExactInterest.Amount()
		seenSources[netWorthKey(model.NetWorthSourcePlan, row.ID)] = true
		linked := row.AccountID != nil && strings.TrimSpace(*row.AccountID) != ""
		if linked && debtAccountIDs[*row.AccountID] {
			value.AccountComponentCount++
			continue
		}
		balance, balanceErr := row.PrincipalBalance.AddChecked(row.InterestBalance)
		amount := netWorthAmount(balance)
		if balanceErr != nil || row.PrincipalBalance < 0 || row.InterestBalance < 0 {
			amount = nil
		}
		if amount != nil && *amount == 0 {
			continue
		}
		add(model.NetWorthSourcePlan, row.ID, row.Name, "liability", netWorthPlanRevision(row), amount, false, linked)
	}
	var reminders []struct {
		model.Reminder
		ExactBalance money.ExactAmount `gorm:"column:exact_balance"`
	}
	if err := db.Model(&model.Reminder{}).Unscoped().
		Select("reminders.*, reminders.current_balance_cents AS exact_balance").
		Where("user_id = ?", userID).Find(&reminders).Error; err != nil {
		return nil, err
	}
	for _, source := range reminders {
		row := source.Reminder
		if row.CurrentBalance != nil {
			balance := source.ExactBalance.Amount()
			row.CurrentBalance = &balance
		}
		seenSources[netWorthKey(model.NetWorthSourceReminder, row.ID)] = true
		linked := row.AccountID != nil && strings.TrimSpace(*row.AccountID) != ""
		if linked && debtAccountIDs[*row.AccountID] {
			value.AccountComponentCount++
			continue
		}
		if row.CurrentBalance != nil && *row.CurrentBalance == 0 {
			continue
		}
		var amount *money.Amount
		if row.CurrentBalance != nil {
			amount = netWorthAmount(*row.CurrentBalance)
		}
		revision := netWorthReminderRevision(row)
		// No fallback to original principal, credit limits or historical payments.
		add(model.NetWorthSourceReminder, row.ID, row.Name, "liability", revision, amount, row.DeletedAt.Valid, linked)
	}

	var decisions []model.NetWorthDecision
	if err := db.Where("user_id = ?", userID).Order("revision DESC").Find(&decisions).Error; err != nil {
		return nil, err
	}
	latest := make(map[string]model.NetWorthDecision)
	for _, row := range decisions {
		key := netWorthKey(row.SourceType, row.SourceID)
		if _, exists := latest[key]; !exists {
			latest[key] = row
		}
	}
	for key, row := range latest {
		if !seenSources[key] && validNetWorthSource(row.SourceType) {
			add(row.SourceType, row.SourceID, "来源已缺失 · "+row.SourceID, "",
				netWorthDigest([]string{"missing-source-v1", row.SourceType, row.SourceID}), nil, false, false)
			value.Candidates[len(value.Candidates)-1].PendingReason = "source_unavailable"
		}
	}
	// Resolve included sources first, then direct representation relationships.
	// A stale or removed canonical source invalidates dependants instead of hiding them.
	for i := range value.Candidates {
		item := &value.Candidates[i]
		row, exists := latest[netWorthKey(item.SourceType, item.SourceID)]
		if !exists {
			continue
		}
		item.DecisionRevision = row.Revision
		if item.PendingReason == "source_unavailable" {
			continue
		}
		if row.SourceRevision != item.SourceRevision {
			item.PendingReason = "source_changed"
			continue
		}
		if row.Decision == model.NetWorthInclude && item.CanInclude {
			item.Decision, item.PendingReason = model.NetWorthInclude, ""
			item.RepresentationRevision = netWorthDigest(struct {
				SourceRevision string
				DecisionID     string
				Revision       uint64
			}{item.SourceRevision, row.ID, row.Revision})
			value.RepresentationTargets = append(value.RepresentationTargets, NetWorthTarget{
				SourceType: item.SourceType, SourceID: item.SourceID, Title: item.Title, Side: item.Side,
				Amount: *item.Amount, Revision: item.RepresentationRevision,
			})
		}
	}
	targets := make(map[string]NetWorthTarget, len(value.RepresentationTargets))
	for _, target := range value.RepresentationTargets {
		targets[netWorthKey(target.SourceType, target.SourceID)] = target
	}
	for i := range value.Candidates {
		item := &value.Candidates[i]
		row, exists := latest[netWorthKey(item.SourceType, item.SourceID)]
		if exists && row.SourceRevision == item.SourceRevision && row.Decision == model.NetWorthRepresented {
			target, found := targets[netWorthKey(row.RepresentedByType, row.RepresentedByID)]
			if found && target.Revision == row.RepresentedByRevision && target.Side == item.Side &&
				!(target.SourceType == item.SourceType && target.SourceID == item.SourceID) {
				item.Decision, item.PendingReason = model.NetWorthRepresented, ""
				item.RepresentedByType, item.RepresentedByID = row.RepresentedByType, row.RepresentedByID
			} else {
				item.PendingReason = "representation_changed"
			}
		}
		switch item.Decision {
		case model.NetWorthInclude:
			if item.Side == "asset" {
				value.ConfirmedReceivable, err = value.ConfirmedReceivable.AddChecked(*item.Amount)
			} else {
				value.ConfirmedPayable, err = value.ConfirmedPayable.AddChecked(*item.Amount)
			}
			if err != nil {
				return nil, ErrNetWorthInvalid
			}
		case model.NetWorthPending:
			value.PendingCount++
		}
	}
	value.ConfirmedNetWorth, err = value.AccountNetAssets.AddChecked(value.ConfirmedReceivable)
	if err != nil {
		return nil, ErrNetWorthInvalid
	}
	value.ConfirmedNetWorth, err = value.ConfirmedNetWorth.SubChecked(value.ConfirmedPayable)
	if err != nil {
		return nil, ErrNetWorthInvalid
	}
	if value.PendingCount > 0 {
		value.Coverage = "pending"
	} else {
		complete := value.ConfirmedNetWorth
		value.ExtendedNetWorth = &complete
	}
	sort.Slice(value.Candidates, func(i, j int) bool {
		return netWorthKey(value.Candidates[i].SourceType, value.Candidates[i].SourceID) <
			netWorthKey(value.Candidates[j].SourceType, value.Candidates[j].SourceID)
	})
	sort.Slice(value.RepresentationTargets, func(i, j int) bool {
		return netWorthKey(value.RepresentationTargets[i].SourceType, value.RepresentationTargets[i].SourceID) <
			netWorthKey(value.RepresentationTargets[j].SourceType, value.RepresentationTargets[j].SourceID)
	})
	return value, nil
}
