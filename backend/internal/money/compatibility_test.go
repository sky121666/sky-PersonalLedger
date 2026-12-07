package money

import (
	"encoding/json"
	"testing"
)

// These literals characterize the pre-migration decimal adapter, including its
// historical normalization at large magnitudes. The integer core is exact;
// this compatibility layer must not silently change existing payload hashes.
func TestLegacyAmountBoundaryEncoding(t *testing.T) {
	for _, tc := range []struct {
		amount Amount
		cents  int64
		wire   string
	}{
		{35184372088832.125, 3518437208883214, "35184372088832.14"},
		{-35184372088832.125, -3518437208883214, "-35184372088832.14"},
		{12.34, 1234, "12.34"},
	} {
		minor, err := tc.amount.MinorUnits()
		if err != nil || minor.Cents() != tc.cents {
			t.Errorf("legacy checked cents = %d, %v; want %d", minor.Cents(), err, tc.cents)
		}
		value, err := tc.amount.Value()
		if err != nil || value != tc.cents {
			t.Errorf("legacy SQL cents = %v, %v; want %d", value, err, tc.cents)
		}
		wire, err := json.Marshal(tc.amount)
		if err != nil || string(wire) != tc.wire {
			t.Errorf("legacy JSON = %s, %v; want %s", wire, err, tc.wire)
		}
		valueAfterAdd, err := tc.amount.Add(0).Value()
		if err != nil || valueAfterAdd != value {
			t.Errorf("balance/log normalization diverged: %v -> %v, %v", value, valueAfterAdd, err)
		}
	}
}

func TestLegacyFromFloatNormalization(t *testing.T) {
	got, err := FromFloat(35184372088832.125)
	if err != nil || got != Amount(35184372088832.13) {
		t.Fatalf("FromFloat changed historical normalization: %.17f, %v", got, err)
	}
}
