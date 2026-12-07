package money

import (
	"encoding/json"
	"math"
	"testing"
)

// These values can be constructed by internal Go callers even though JSON
// decoding rejects them. No later conversion may turn them into a valid zero.
func TestInvalidAmountCannotBecomeValidMoney(t *testing.T) {
	for name, value := range map[string]Amount{
		"nan": Amount(math.NaN()), "infinity": Amount(math.Inf(1)),
		"outside-range": Amount(1e100),
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := value.Value(); err == nil {
				t.Error("invalid amount accepted by SQL boundary")
			}
			if _, err := json.Marshal(value); err == nil {
				t.Error("invalid amount accepted by JSON boundary")
			}
			for operation, got := range map[string]Amount{
				"add": value.Add(1), "subtract": value.Sub(1),
				"negate": value.Negate(), "divide": value.Divide(2),
				"invalid-right-add":      Amount(1).Add(value),
				"invalid-right-subtract": Amount(1).Sub(value),
			} {
				if got.IsValid() {
					t.Errorf("%s silently produced valid amount %v", operation, got)
				}
			}
			if !math.IsNaN(value.Float64()) {
				t.Error("invalid amount became a valid floating-point display value")
			}
		})
	}
}

func TestInvalidMoneyDivisionDoesNotBecomeZero(t *testing.T) {
	for _, divisor := range []int64{0, -1} {
		if got := Amount(12.34).Divide(divisor); got.IsValid() {
			t.Errorf("division by %d produced valid amount %v", divisor, got)
		}
	}
}

func TestSQLFractionalCentsAreRejectedWithoutChangingReceiver(t *testing.T) {
	amount := Amount(12.34)
	if err := amount.Scan(float64(123.5)); err == nil {
		t.Fatal("fractional SQL minor units silently rounded")
	}
	if amount != 12.34 {
		t.Fatalf("failed scan changed amount: %v", amount)
	}
}
