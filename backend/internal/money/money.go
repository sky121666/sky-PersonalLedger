package money

import (
	"database/sql/driver"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"
)

var errInvalidMoney = errors.New("invalid money amount")

const maxExactCents int64 = 1<<53 - 1

// Amount is a public decimal money value backed by integer cents in SQL.
// Keeping the JSON representation decimal preserves the existing API while
// all persistence and explicit arithmetic use the cent helpers below.
type Amount float64

func FromCents(cents int64) Amount {
	if cents > maxExactCents || cents < -maxExactCents {
		return Amount(math.NaN())
	}
	return Amount(float64(cents) / 100)
}

func FromFloat(value float64) (Amount, error) {
	if !Amount(value).IsValid() {
		return 0, errInvalidMoney
	}
	minor, err := NewMinor(int64(math.Round(value * 100)))
	if err != nil {
		return 0, err
	}
	return FromCents(minor.Cents()), nil
}

func MustFromFloat(value float64) Amount {
	amount, err := FromFloat(value)
	if err != nil {
		panic(err)
	}
	return amount
}

// MinorUnits is the checked boundary into integer financial calculations.
func (a Amount) MinorUnits() (Minor, error) {
	// Preserve the legacy adapter's two-step normalization. Removing the
	// intermediate decimal representation changes valid, large internal values
	// and therefore persisted cents, account logs and idempotency fingerprints.
	// New integer-domain code constructs Minor directly and avoids this bridge.
	normalized, err := FromFloat(float64(a))
	if err != nil {
		return Minor{}, err
	}
	return NewMinor(int64(math.Round(float64(normalized) * 100)))
}

// Cents is retained for validated legacy display/fingerprint consumers.
// Deprecated: writes and arithmetic must use MinorUnits and handle its error.
func (a Amount) Cents() int64 {
	minor, err := a.MinorUnits()
	if err != nil {
		return 0
	}
	return minor.Cents()
}

func (a Amount) Float64() float64 {
	minor, err := a.MinorUnits()
	if err != nil {
		return math.NaN()
	}
	return float64(FromCents(minor.Cents()))
}

func (a Amount) IsValid() bool {
	value := float64(a)
	return !math.IsNaN(value) && !math.IsInf(value, 0) && value <= float64(maxExactCents)/100 && value >= -float64(maxExactCents)/100
}

func (a Amount) Add(other Amount) Amount {
	left, err := a.MinorUnits()
	if err != nil {
		return Amount(math.NaN())
	}
	right, err := other.MinorUnits()
	if err != nil {
		return Amount(math.NaN())
	}
	result, err := left.Add(right)
	if err != nil {
		return Amount(math.NaN())
	}
	return FromCents(result.Cents())
}

func (a Amount) Sub(other Amount) Amount {
	left, err := a.MinorUnits()
	if err != nil {
		return Amount(math.NaN())
	}
	right, err := other.MinorUnits()
	if err != nil {
		return Amount(math.NaN())
	}
	result, err := left.Sub(right)
	if err != nil {
		return Amount(math.NaN())
	}
	return FromCents(result.Cents())
}

func (a Amount) Negate() Amount {
	minor, err := a.MinorUnits()
	if err != nil {
		return Amount(math.NaN())
	}
	return FromCents(minor.Negate().Cents())
}

func (a Amount) Divide(divisor int64) Amount {
	minor, err := a.MinorUnits()
	if err != nil {
		return Amount(math.NaN())
	}
	result, err := minor.Divide(divisor)
	if err != nil {
		return Amount(math.NaN())
	}
	return FromCents(result.Cents())
}

func (a Amount) MarshalJSON() ([]byte, error) {
	minor, err := a.MinorUnits()
	if err != nil {
		return nil, err
	}
	return []byte(formatCents(minor.Cents())), nil
}

func (a *Amount) UnmarshalJSON(data []byte) error {
	if a == nil {
		return errInvalidMoney
	}
	data = []byte(strings.TrimSpace(string(data)))
	if len(data) == 0 || data[0] == '"' {
		return errInvalidMoney
	}
	var number json.Number
	if err := json.Unmarshal(data, &number); err != nil {
		return errInvalidMoney
	}
	cents, err := CentsFromDecimalString(number.String())
	if err != nil {
		return err
	}
	minor, err := NewMinor(cents)
	if err != nil {
		return err
	}
	amount, err := FromMinor(minor)
	if err != nil {
		return err
	}
	*a = amount
	return nil
}

func (a Amount) Value() (driver.Value, error) {
	minor, err := a.MinorUnits()
	if err != nil {
		return nil, err
	}
	return minor.Cents(), nil
}

func (a *Amount) Scan(value any) error {
	if a == nil {
		return errInvalidMoney
	}
	var cents int64
	switch typed := value.(type) {
	case int64:
		cents = typed
	case int32:
		cents = int64(typed)
	case int:
		cents = int64(typed)
	case float64:
		if math.IsNaN(typed) || math.IsInf(typed, 0) || math.Trunc(typed) != typed || typed > float64(maxExactCents) || typed < -float64(maxExactCents) {
			return errInvalidMoney
		}
		cents = int64(typed)
	case []byte:
		parsed, err := strconv.ParseInt(string(typed), 10, 64)
		if err != nil {
			return fmt.Errorf("scan money cents: %w", err)
		}
		cents = parsed
	case string:
		parsed, err := strconv.ParseInt(typed, 10, 64)
		if err != nil {
			return fmt.Errorf("scan money cents: %w", err)
		}
		cents = parsed
	default:
		return fmt.Errorf("scan money cents from %T", value)
	}
	// Retain legacy FromCents tolerance on SQL Scan so historical inexact rows
	// remain readable for idempotency replay and side-column ExactAmount checks
	// (e.g. ErrAccountSummaryOverflow). New JSON ingress uses FromMinor strictly.
	amount := FromCents(cents)
	if !amount.IsValid() {
		return errInvalidMoney
	}
	*a = amount
	return nil
}

func (Amount) GormDataType() string {
	return "bigint"
}

func formatCents(cents int64) string {
	sign := ""
	absolute := uint64(cents)
	if cents < 0 {
		sign = "-"
		absolute = uint64(-(cents + 1)) + 1
	}
	return sign + strconv.FormatUint(absolute/100, 10) + "." + fmt.Sprintf("%02d", absolute%100)
}

func CentsFromDecimalString(value string) (int64, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		return 0, errInvalidMoney
	}

	sign := int64(1)
	if strings.HasPrefix(value, "-") {
		sign = -1
		value = strings.TrimPrefix(value, "-")
	} else if strings.HasPrefix(value, "+") {
		value = strings.TrimPrefix(value, "+")
	}
	if value == "" || value == "." {
		return 0, errInvalidMoney
	}

	parts := strings.Split(value, ".")
	if len(parts) > 2 {
		return 0, errInvalidMoney
	}

	wholePart := parts[0]
	if wholePart == "" {
		wholePart = "0"
	}
	if !isDigits(wholePart) {
		return 0, errInvalidMoney
	}

	whole, err := strconv.ParseUint(wholePart, 10, 64)
	if err != nil {
		return 0, errInvalidMoney
	}
	var fractionalCents uint64

	if len(parts) == 2 {
		fractionalPart := parts[1]
		if fractionalPart != "" && !isDigits(fractionalPart) {
			return 0, errInvalidMoney
		}

		firstTwoDigits := fractionalPart
		if len(firstTwoDigits) > 2 {
			firstTwoDigits = firstTwoDigits[:2]
		}
		for len(firstTwoDigits) < 2 {
			firstTwoDigits += "0"
		}
		fractionalCents, err = strconv.ParseUint(firstTwoDigits, 10, 64)
		if err != nil {
			return 0, err
		}

		if len(fractionalPart) > 2 && fractionalPart[2] >= '5' {
			fractionalCents++
		}
	}
	if fractionalCents == 100 {
		if whole == math.MaxUint64 {
			return 0, errInvalidMoney
		}
		whole++
		fractionalCents = 0
	}

	limit := uint64(math.MaxInt64)
	if sign < 0 {
		limit++
	}
	if whole > limit/100 || (whole == limit/100 && fractionalCents > limit%100) {
		return 0, errInvalidMoney
	}
	absolute := whole*100 + fractionalCents
	if sign > 0 {
		return int64(absolute), nil
	}
	if absolute == uint64(math.MaxInt64)+1 {
		return math.MinInt64, nil
	}
	return -int64(absolute), nil
}

func isDigits(value string) bool {
	for _, ch := range value {
		if ch < '0' || ch > '9' {
			return false
		}
	}
	return true
}
