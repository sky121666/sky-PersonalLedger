package money

import (
	"encoding/json"
	"math"
	"testing"
)

func TestCheckedMoneyPreservesWireAndRejectsLossyResults(t *testing.T) {
	for _, tc := range []struct{ a, b, want Amount }{{0.1, 0.2, 0.3}, {-12.34, 0.01, -12.33}, {35184372088832.125, 0, 35184372088832.14}} {
		got, err := tc.a.AddChecked(tc.b)
		if err != nil || got != tc.want {
			t.Errorf("%v + %v = %v, %v; want %v", tc.a, tc.b, got, err, tc.want)
		}
	}
	for _, tc := range []struct{ a, b Amount }{{70368744177664, 0.01}, {-70368744177664, -0.01}, {90071992547400, 20}, {Amount(math.NaN()), 1}, {1, Amount(math.Inf(1))}} {
		if _, err := tc.a.AddChecked(tc.b); err == nil {
			t.Errorf("lossy or invalid addition accepted: %v + %v", tc.a, tc.b)
		}
	}
	got, err := Amount(10).SubChecked(3.33)
	if err != nil || got != 6.67 {
		t.Fatalf("checked subtraction = %v, %v", got, err)
	}
	if _, err := Amount(-70368744177664).SubChecked(0.01); err == nil {
		t.Fatal("lossy subtraction accepted")
	}
	minor, _ := NewMinor(1234)
	amount, err := FromMinor(minor)
	encoded, jsonErr := json.Marshal(amount)
	value, sqlErr := amount.Value()
	if err != nil || jsonErr != nil || sqlErr != nil || string(encoded) != "12.34" || value != int64(1234) {
		t.Fatalf("wire changed: %s / %v; errors=%v/%v/%v", encoded, value, err, jsonErr, sqlErr)
	}
}

func TestCheckedMoneyDivisionKeepsCentRoundingAndRejectsInvalidInputs(t *testing.T) {
	for _, item := range []struct {
		value   Amount
		divisor int64
		want    Amount
	}{
		{10, 3, 3.33}, {-10, 3, -3.33}, {0.01, 2, 0.01},
		{-0.01, 2, -0.01}, {0.105, 2, 0.06},
	} {
		got, err := item.value.DivideChecked(item.divisor)
		if err != nil || got != item.want {
			t.Errorf("%v / %d = %v, %v; want %v", item.value, item.divisor, got, err, item.want)
		}
	}
	for _, item := range []struct {
		value   Amount
		divisor int64
	}{{1, 0}, {1, -1}, {Amount(math.NaN()), 1}, {Amount(math.Inf(1)), 2}} {
		if _, err := item.value.DivideChecked(item.divisor); err == nil {
			t.Errorf("invalid division accepted: %+v", item)
		}
	}
}
