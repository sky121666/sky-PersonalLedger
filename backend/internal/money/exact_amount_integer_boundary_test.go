package money

import (
	"database/sql"
	"math"
	"path/filepath"
	"strconv"
	"testing"

	_ "github.com/mattn/go-sqlite3"
)

func TestExactAmountIntegerBoundarySQLiteAggregates(t *testing.T) {
	db, err := sql.Open("sqlite3", filepath.Join(t.TempDir(), "exact.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	for _, scenario := range []struct {
		name    string
		left    any
		right   any
		want    int64
		wantErr bool
	}{
		{"empty", nil, nil, 0, false},
		{"exact-positive", int64(3518437208883214), int64(0), 3518437208883214, false},
		{"exact-negative", int64(-3518437208883214), int64(0), -3518437208883214, false},
		{"maximum", MaxMinorUnits, int64(0), MaxMinorUnits, false},
		{"inexact-positive", int64(3518437208883212), int64(1), 0, true},
		{"inexact-negative", int64(-3518437208883212), int64(-1), 0, true},
		{"outside-range", MaxMinorUnits, int64(1), 0, true},
		{"sqlite-overflow", int64(math.MaxInt64), int64(1), 0, true},
		{"fractional-cent", 1.5, int64(0), 0, true},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			var amount ExactAmount
			err := db.QueryRow("SELECT SUM(cents) FROM (SELECT ? AS cents UNION ALL SELECT ?)", scenario.left, scenario.right).Scan(&amount)
			if scenario.wantErr {
				if err == nil {
					t.Fatalf("inexact aggregate accepted: %v", amount.Amount())
				}
				return
			}
			if err != nil || amount.Amount().Cents() != scenario.want {
				t.Fatalf("aggregate cents = %d, err=%v; want %d", amount.Amount().Cents(), err, scenario.want)
			}
		})
	}
}

func TestExactAmountIntegerBoundaryDriverValues(t *testing.T) {
	for _, value := range []any{int64(123), int32(123), int(123), float64(123), "123", []byte("123")} {
		var amount ExactAmount
		if err := amount.Scan(value); err != nil || amount.Amount().Cents() != 123 {
			t.Fatalf("scan %T: amount=%v err=%v", value, amount.Amount(), err)
		}
	}
	for _, value := range []any{
		"9223372036854775808", []byte("-9223372036854775809"),
		"", []byte{}, "1.5", []byte("1.5"), "1e2", "+", "-", "1.", []byte("invalid"),
		true, 1.2, math.NaN(), math.Inf(1), math.Inf(-1),
		int64(math.MinInt64), int64(math.MaxInt64),
		float64(MaxMinorUnits + 1), int64(3518437208883213),
	} {
		var amount ExactAmount
		if err := amount.Scan(int64(123)); err != nil {
			t.Fatal(err)
		}
		if err := amount.Scan(value); err == nil || amount.Amount() != 0 {
			t.Fatalf("scan %T(%v) kept invalid or previous amount: %v, %v", value, value, amount.Amount(), err)
		}
	}
	var amount ExactAmount
	if err := amount.Scan(int64(123)); err != nil {
		t.Fatal(err)
	}
	if err := amount.Scan(nil); err != nil || amount.Amount() != 0 {
		t.Fatalf("NULL did not reset amount: %v, %v", amount.Amount(), err)
	}
	var nilAmount *ExactAmount
	if nilAmount.Scan(nil) == nil || nilAmount.Scan(int64(0)) == nil {
		t.Fatal("nil scanner accepted")
	}
}

func TestExactAmountAcrossPrecisionTransitions(t *testing.T) {
	// At these powers of two the spacing between decimal float values changes.
	// Use the legacy SQL encoder as the oracle, including for adjacent valid cents.
	var total ExactAmount
	for _, center := range []int64{0, (1 << 45) * 100, (1 << 46) * 100, MaxMinorUnits - 512} {
		for delta := int64(-512); delta <= 512; delta++ {
			for _, cents := range []int64{center + delta, -(center + delta)} {
				want := FromCents(cents)
				back, err := want.Value()
				exact := err == nil && back == cents
				if !exact {
					want = 0
				}
				if err := total.Scan(cents); (err == nil) != exact || total.Amount() != want {
					t.Fatalf("Scan(%d) = %v, %v; want %v, exact=%t", cents, total.Amount(), err, want, exact)
				}
			}
		}
	}
}

func TestExactAmountRejectsDriftDuringScanAcrossDriverEncodings(t *testing.T) {
	var a ExactAmount
	if a.Amount() != 0 || a.GormDataType() != "bigint" {
		t.Fatal("invalid zero value or SQL type")
	}
	var scan sql.Scanner = &a
	for _, n := range []int64{3518437208883213, -3518437208883213, 9007199254740990, -9007199254740990, MaxMinorUnits + 1, -MaxMinorUnits - 1} {
		decimal := strconv.FormatInt(n, 10)
		for _, raw := range []any{n, float64(n), decimal, []byte(decimal)} {
			if err := scan.Scan(int64(99)); err != nil || a.Amount() != 0.99 {
				t.Fatalf("cannot reuse scanner: %v, %v", a.Amount(), err)
			}
			if err := scan.Scan(raw); err == nil || a.Amount() != 0 {
				t.Errorf("Scan(%T %v) = %v, %v; want immediate error and zero", raw, raw, a.Amount(), err)
			}
		}
	}
}
