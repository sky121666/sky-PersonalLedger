package service

import (
	"bytes"
	"encoding/json"
	"strings"

	"github.com/sky/personal-ledger/internal/money"
)

func (r *SetBudgetRevisionRequest) UnmarshalJSON(data []byte) error {
	type request SetBudgetRevisionRequest
	var decoded struct {
		request
		Amount json.RawMessage `json:"amount"`
	}
	if err := json.Unmarshal(data, &decoded); err != nil {
		return err
	}
	amount, err := parseBudgetRevisionMoney(decoded.Amount)
	if err != nil {
		return err
	}
	*r = SetBudgetRevisionRequest(decoded.request)
	r.Amount = amount
	return nil
}

func parseBudgetRevisionMoney(raw json.RawMessage) (money.Amount, error) {
	raw = bytes.TrimSpace(raw)
	if len(raw) == 0 || raw[0] < '0' || raw[0] > '9' {
		return 0, ErrInvalidBudgetRevision
	}
	var number json.Number
	if err := json.Unmarshal(raw, &number); err != nil {
		return 0, ErrInvalidBudgetRevision
	}
	decimal := number.String()
	if _, fractional, found := strings.Cut(decimal, "."); found && len(fractional) > 2 &&
		strings.Trim(fractional[2:], "0") != "" {
		return 0, ErrInvalidBudgetRevision
	}
	cents, err := money.CentsFromDecimalString(decimal)
	if err != nil {
		return 0, ErrInvalidBudgetRevision
	}
	return exactBudgetRevisionMoney(cents)
}

func exactBudgetRevisionMoney(cents int64) (money.Amount, error) {
	amount := money.FromCents(cents)
	// SQL Value uses Cents; retain the original integer before float conversion.
	if cents < 0 || !amount.IsValid() || amount.Cents() != cents {
		return 0, ErrInvalidBudgetRevision
	}
	encoded, err := json.Marshal(amount)
	var read money.Amount
	if err != nil || json.Unmarshal(encoded, &read) != nil || read.Cents() != cents {
		return 0, ErrInvalidBudgetRevision
	}
	return amount, nil
}

func validateBudgetRevisionMoney(amount money.Amount) (money.Amount, error) {
	if !amount.IsValid() || amount < 0 {
		return 0, ErrInvalidBudgetRevision
	}
	exact, err := exactBudgetRevisionMoney(amount.Cents())
	if err != nil || exact != amount {
		return 0, ErrInvalidBudgetRevision
	}
	return exact, nil
}
