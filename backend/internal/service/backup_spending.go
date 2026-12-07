package service

import (
	"encoding/json"
	"fmt"
	"strings"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
)

const spendingBackupVersion = "2.10"

// Keep legacy null distinct from an explicitly recorded zero contribution.
type backupSpendingTransaction struct {
	backupImportTransaction
	SpendingPolicyVersion int           `json:"spending_policy_version"`
	SpendingAmount        *money.Amount `json:"spending_amount"`
	PrincipalSpendingMode string        `json:"principal_spending_mode"`
	InterestSpendingMode  string        `json:"interest_spending_mode"`
}

type backupSpendingReminder struct {
	backupReminder
	PrincipalSpendingMode string `json:"principal_spending_mode"`
}

type backupV210 struct {
	backupV28
	Transactions          []backupSpendingTransaction `json:"transactions"`
	Reminders             []backupSpendingReminder    `json:"reminders"`
	RepaymentRequests     []model.RepaymentRequest    `json:"repayment_requests"`
	RepaymentRequestCount int                         `json:"repayment_request_count"`
}

func encodeBackupSpendingTransaction(row model.Transaction) backupSpendingTransaction {
	return backupSpendingTransaction{
		backupImportTransaction: encodeBackupImportTransaction(row),
		SpendingPolicyVersion:   row.SpendingPolicyVersion, SpendingAmount: row.SpendingAmount,
		PrincipalSpendingMode: row.PrincipalSpendingMode, InterestSpendingMode: row.InterestSpendingMode,
	}
}

func encodeBackupSpendingReminder(row model.Reminder) backupSpendingReminder {
	return backupSpendingReminder{backupReminder: encodeBackupReminder(row), PrincipalSpendingMode: row.PrincipalSpendingMode}
}

func supportedBackupVersion(version string) bool {
	switch version {
	case "2.1", "2.2", "2.3", currentBackupVersion, managedDebtBackupVersion,
		inventoryBackupVersion, inventoryDeletionBackupVersion, importDedupBackupVersion,
		creationIntentBackupVersion, spendingBackupVersion, budgetNetBackupVersion:
		return true
	default:
		return false
	}
}

func hasBackupSpendingEvidence(version string) bool {
	return version == spendingBackupVersion || version == budgetNetBackupVersion
}

func hasBackupSpendingData(b *FullBackupData) bool {
	for _, row := range b.Transactions {
		if row.SpendingPolicyVersion != 0 || row.SpendingAmount != nil || row.PrincipalSpendingMode != "" || row.InterestSpendingMode != "" {
			return true
		}
	}
	for _, row := range b.Reminders {
		if row.PrincipalSpendingMode != "" {
			return true
		}
	}
	return false
}

func validateBackupSpending(b *FullBackupData) error {
	if !hasBackupSpendingEvidence(b.Version) && hasBackupSpendingData(b) {
		return invalidBackupJSON(fmt.Errorf("spending policy requires backup version %s", spendingBackupVersion))
	}
	for i, row := range b.Transactions {
		switch row.SpendingPolicyVersion {
		case model.SpendingPolicyVersionLegacy:
			if row.SpendingAmount != nil || row.PrincipalSpendingMode != "" || row.InterestSpendingMode != "" {
				return invalidBackupJSON(fmt.Errorf("transactions[%d] has spending fields with legacy policy", i))
			}
		case model.SpendingPolicyVersionPayment:
			if row.Type != "expense" || row.Source != "reminder" || row.ReminderID == nil || *row.ReminderID == "" ||
				row.AccountID == "" || row.DebtOperationID != nil || row.LendingID != nil || row.ToAccountID != nil || row.RecurringID != nil {
				return invalidBackupJSON(fmt.Errorf("transactions[%d] has an invalid payment spending origin", i))
			}
			if row.PrincipalSpendingMode == "" || !model.IsValidPrincipalSpendingMode(row.PrincipalSpendingMode) ||
				row.InterestSpendingMode == "" || !model.IsValidInterestSpendingMode(row.InterestSpendingMode) {
				return invalidBackupJSON(fmt.Errorf("transactions[%d] has invalid spending modes", i))
			}
			if row.SpendingAmount == nil || !exactBackupSpendingMoney(*row.SpendingAmount) ||
				!exactBackupSpendingMoney(row.Amount) || !exactBackupSpendingMoney(row.PrincipalAmount) || !exactBackupSpendingMoney(row.InterestAmount) {
				return invalidBackupJSON(fmt.Errorf("transactions[%d] has invalid spending money", i))
			}
			amountMinor, amountErr := row.Amount.MinorUnits()
			principalMinor, principalErr := row.PrincipalAmount.MinorUnits()
			interestMinor, interestErr := row.InterestAmount.MinorUnits()
			spendingMinor, spendingErr := row.SpendingAmount.MinorUnits()
			if amountErr != nil || principalErr != nil || interestErr != nil || spendingErr != nil {
				return invalidBackupJSON(fmt.Errorf("transactions[%d] has invalid spending money", i))
			}
			totalMinor, err := principalMinor.Add(interestMinor)
			if err != nil || totalMinor != amountMinor || amountMinor.Cents() == 0 {
				return invalidBackupJSON(fmt.Errorf("transactions[%d] has an inconsistent payment split", i))
			}
			var contributionMinor money.Minor
			if row.PrincipalSpendingMode == model.PrincipalSpendingOnPayment {
				contributionMinor, err = contributionMinor.Add(principalMinor)
				if err != nil {
					return invalidBackupJSON(fmt.Errorf("transactions[%d] has an inconsistent spending contribution", i))
				}
			}
			if row.InterestSpendingMode == model.InterestSpendingNewExpense {
				contributionMinor, err = contributionMinor.Add(interestMinor)
				if err != nil {
					return invalidBackupJSON(fmt.Errorf("transactions[%d] has an inconsistent spending contribution", i))
				}
			}
			if contributionMinor != spendingMinor {
				return invalidBackupJSON(fmt.Errorf("transactions[%d] has an inconsistent spending contribution", i))
			}
		default:
			return invalidBackupJSON(fmt.Errorf("transactions[%d] has an unsupported spending policy", i))
		}
	}
	for i, row := range b.Reminders {
		if !model.IsValidPrincipalSpendingMode(row.PrincipalSpendingMode) {
			return invalidBackupJSON(fmt.Errorf("reminders[%d] has an invalid principal spending default", i))
		}
	}
	return nil
}

func exactBackupSpendingMoney(amount money.Amount) bool {
	return amount.IsValid() && amount >= 0 && amount == money.FromCents(amount.Cents())
}

type backupSpendingJSONState struct {
	present               bool
	incomplete            error
	repaymentRequestCount int
	declaredRequestCount  *int
}

func canonicalBackupSpendingField(value string) (string, bool) {
	for _, field := range []struct{ name, alias string }{
		{"spending_policy_version", "SpendingPolicyVersion"},
		{"spending_amount", "SpendingAmount"},
		{"principal_spending_mode", "PrincipalSpendingMode"},
		{"interest_spending_mode", "InterestSpendingMode"},
	} {
		if strings.EqualFold(value, field.name) || strings.EqualFold(value, field.alias) {
			return field.name, true
		}
	}
	return "", false
}

func canonicalBackupPaymentMoneyField(value string) (string, bool) {
	for _, field := range []string{"amount", "principal_amount", "interest_amount"} {
		if strings.EqualFold(value, field) {
			return field, true
		}
	}
	return "", false
}

// This scan runs before slice allocation, irrespective of where version occurs
// in the envelope. Even explicit null/zero keys disqualify a legacy envelope.
func scanBackupSpendingRow(decoder *json.Decoder, collection string, state *backupSpendingJSONState) error {
	opening, err := decoder.Token()
	if err != nil {
		return err
	}
	if opening != json.Delim('{') {
		return fmt.Errorf("%s rows must be objects", collection)
	}
	seen := map[string]bool{}
	invalidMoney := false
	for decoder.More() {
		token, err := decoder.Token()
		if err != nil {
			return err
		}
		key, ok := token.(string)
		if !ok {
			return fmt.Errorf("invalid %s row field", collection)
		}
		if canonical, policy := canonicalBackupSpendingField(key); policy {
			state.present = true
			if key != canonical || seen[canonical] {
				return fmt.Errorf("non-canonical or duplicate %s field", canonical)
			}
			seen[canonical] = true
			value, err := decoder.Token()
			if err != nil {
				return err
			}
			switch canonical {
			case "spending_policy_version":
				number, ok := value.(json.Number)
				if !ok {
					return fmt.Errorf("spending_policy_version must be an integer")
				}
				if _, err := number.Int64(); err != nil {
					return fmt.Errorf("spending_policy_version must be an integer")
				}
			case "spending_amount":
				if value != nil && !exactBackupSpendingJSONMoney(value) {
					return fmt.Errorf("spending_amount must be null or an exact decimal amount")
				}
			default:
				if _, ok := value.(string); !ok {
					return fmt.Errorf("%s must be a string", canonical)
				}
			}
			if collection == "reminders" && canonical != "principal_spending_mode" {
				return fmt.Errorf("reminders cannot contain %s", canonical)
			}
		} else if canonical, monetary := canonicalBackupPaymentMoneyField(key); collection == "transactions" && monetary {
			// Defer these violations until the envelope version is known:
			// only 2.10 requires canonical, unique, exact-cent money keys.
			invalidMoney = invalidMoney || key != canonical || seen[canonical]
			seen[canonical] = true
			value, err := decoder.Token()
			if err != nil {
				return err
			}
			if _, nested := value.(json.Delim); nested {
				return fmt.Errorf("%s must be a decimal amount", key)
			}
			invalidMoney = invalidMoney || !exactBackupSpendingJSONMoney(value)
		} else if err := skipBackupJSONValue(decoder, 2); err != nil {
			return err
		}
	}
	closing, err := decoder.Token()
	if err != nil {
		return err
	}
	if closing != json.Delim('}') {
		return fmt.Errorf("invalid %s row", collection)
	}
	required := []string{"principal_spending_mode"}
	if collection == "transactions" {
		required = []string{"spending_policy_version", "spending_amount", "principal_spending_mode", "interest_spending_mode"}
	}
	if state.incomplete == nil {
		for _, field := range required {
			if !seen[field] {
				state.incomplete = fmt.Errorf("%s rows require an explicit %s", collection, field)
				break
			}
		}
		if invalidMoney {
			state.incomplete = fmt.Errorf("%s requires canonical, unique and exact-cent payment amounts", collection)
		}
	}
	return nil
}

func exactBackupSpendingJSONMoney(value any) bool {
	number, ok := value.(json.Number)
	if !ok {
		return false
	}
	text := number.String()
	if dot := strings.IndexByte(text, '.'); dot >= 0 && len(text)-dot > 3 && strings.Trim(text[dot+3:], "0") != "" {
		return false
	}
	var amount money.Amount
	return json.Unmarshal([]byte(text), &amount) == nil
}
