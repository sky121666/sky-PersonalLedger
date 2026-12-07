package money

import (
	"fmt"
	"math"
	"strconv"
)

type ExactAmount struct {
	amount Amount
}

func (a *ExactAmount) Scan(value any) error {
	if a == nil {
		return errInvalidMoney
	}
	a.amount = 0
	var cents int64
	switch typed := value.(type) {
	case nil:
		return nil
	case int64:
		cents = typed
	case int32:
		cents = int64(typed)
	case int:
		cents = int64(typed)
	case float64:
		if math.IsNaN(typed) || math.IsInf(typed, 0) || math.Trunc(typed) != typed || typed > float64(MaxMinorUnits) || typed < -float64(MaxMinorUnits) {
			return errInvalidMoney
		}
		cents = int64(typed)
	case []byte:
		parsed, err := strconv.ParseInt(string(typed), 10, 64)
		if err != nil {
			return fmt.Errorf("scan exact money cents: %w", err)
		}
		cents = parsed
	case string:
		parsed, err := strconv.ParseInt(typed, 10, 64)
		if err != nil {
			return fmt.Errorf("scan exact money cents: %w", err)
		}
		cents = parsed
	default:
		return fmt.Errorf("scan exact money cents from %T", value)
	}
	minor, err := NewMinor(cents)
	if err != nil {
		return err
	}
	amount, err := FromMinor(minor)
	if err != nil {
		return err
	}
	a.amount = amount
	return nil
}

func (a ExactAmount) Amount() Amount {
	return a.amount
}

func (ExactAmount) GormDataType() string {
	return "bigint"
}
