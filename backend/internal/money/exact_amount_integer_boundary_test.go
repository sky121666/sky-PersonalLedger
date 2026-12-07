package money

import (
	"database/sql"
	"math"
	"path/filepath"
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
		"1.5", []byte("invalid"), true, math.NaN(), math.Inf(1),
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
	if err := nilAmount.Scan(int64(0)); err == nil {
		t.Fatal("nil scanner accepted")
	}
}
