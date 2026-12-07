package money

import (
	"encoding/json"
	"math"
	"math/rand/v2"
	"testing"
)

const maxContiguousExactCents int64 = (1<<45)*100 + 1

func assertExactRoundTrip(t *testing.T, cents int64) {
	t.Helper()
	minor, err := NewMinor(cents)
	if err != nil {
		t.Fatalf("NewMinor(%d) unexpected error: %v", cents, err)
	}
	amount, err := FromMinor(minor)
	if err != nil {
		t.Fatalf("FromMinor(%d) unexpected error: %v", cents, err)
	}
	wire, err := json.Marshal(amount)
	if err != nil {
		t.Fatalf("MarshalJSON(%d): %v", cents, err)
	}
	var decoded Amount
	if err := json.Unmarshal(wire, &decoded); err != nil {
		t.Fatalf("UnmarshalJSON(%s): %v", wire, err)
	}
	gotMinor, err := decoded.MinorUnits()
	if err != nil || gotMinor.Cents() != cents {
		t.Fatalf("JSON round-trip %d -> %s -> %d (err=%v)", cents, wire, gotMinor.Cents(), err)
	}
	sqlVal, err := decoded.Value()
	if err != nil || sqlVal != cents {
		t.Fatalf("SQL Value(%d) = %#v (err=%v)", cents, sqlVal, err)
	}
	var scanned Amount
	if err := scanned.Scan(cents); err != nil {
		t.Fatalf("Scan(%d) unexpected error: %v", cents, err)
	}
	scannedMinor, err := scanned.MinorUnits()
	if err != nil || scannedMinor.Cents() != cents {
		t.Fatalf("SQL Scan round-trip %d -> %d (err=%v)", cents, scannedMinor.Cents(), err)
	}
}

func assertNoSilentDrift(t *testing.T, cents int64) {
	t.Helper()
	var exact ExactAmount
	if err := exact.Scan(cents); err == nil {
		got, mErr := exact.Amount().MinorUnits()
		if mErr != nil || got.Cents() != cents {
			t.Fatalf("ExactAmount.Scan(%d) accepted with silent drift -> %d (err=%v)", cents, got.Cents(), mErr)
		}
	}
	wire := []byte(formatCents(cents))
	var decoded Amount
	if err := json.Unmarshal(wire, &decoded); err == nil {
		got, mErr := decoded.MinorUnits()
		if mErr != nil || got.Cents() != cents {
			t.Fatalf("UnmarshalJSON(%s) accepted with silent drift -> %d (err=%v)", wire, got.Cents(), mErr)
		}
	}
}

func TestAmountRejectsKnownInexactBoundaryCounterexamples(t *testing.T) {
	for _, cents := range []int64{
		3518437208883202,
		-3518437208883202,
		3518437208883213,
		-3518437208883213,
		9007199254740990,
		-9007199254740990,
		MaxMinorUnits + 1,
		-MaxMinorUnits - 1,
	} {
		var exact ExactAmount
		if err := exact.Scan(cents); err == nil {
			t.Errorf("ExactAmount.Scan(%d) succeeded, want rejection (got %v)", cents, exact.Amount())
		}
		var decoded Amount
		if err := json.Unmarshal([]byte(formatCents(cents)), &decoded); err == nil {
			t.Errorf("UnmarshalJSON(%s) succeeded, want rejection (got %v)", formatCents(cents), decoded)
		}
	}
	for _, cents := range []int64{
		0, 1, -1, 123456, -123456,
		maxContiguousExactCents - 1, -(maxContiguousExactCents - 1),
		maxContiguousExactCents, -maxContiguousExactCents,
		3518437208883214, -3518437208883214,
		MaxMinorUnits, -MaxMinorUnits,
	} {
		assertExactRoundTrip(t, cents)
	}
}

func TestAmountPropertyNoSilentMutationAcrossRange(t *testing.T) {
	rng := rand.New(rand.NewPCG(20261207, 1))
	for i := 0; i < 4000; i++ {
		var c int64
		switch i % 4 {
		case 0:
			c = rng.Int64N(maxContiguousExactCents + 1)
		case 1:
			c = -rng.Int64N(maxContiguousExactCents + 1)
		case 2:
			c = maxContiguousExactCents + rng.Int64N(MaxMinorUnits-maxContiguousExactCents+1)
		default:
			c = -(maxContiguousExactCents + rng.Int64N(MaxMinorUnits-maxContiguousExactCents+1))
		}
		if c >= -maxContiguousExactCents && c <= maxContiguousExactCents {
			assertExactRoundTrip(t, c)
		} else {
			assertNoSilentDrift(t, c)
		}
	}
}

func FuzzAmountNoSilentDrift(f *testing.F) {
	for _, seed := range []int64{
		0, 1, -1, 3518437208883200, 3518437208883201, 3518437208883202,
		-3518437208883202, 3518437208883213, 3518437208883214,
		9007199254740990, 9007199254740991, 9007199254740992, math.MinInt64, math.MaxInt64,
	} {
		f.Add(seed)
	}
	f.Fuzz(func(t *testing.T, cents int64) {
		if cents >= -maxContiguousExactCents && cents <= maxContiguousExactCents {
			assertExactRoundTrip(t, cents)
			return
		}
		assertNoSilentDrift(t, cents)
	})
}

func FuzzMinorArithmeticInvariants(f *testing.F) {
	f.Add(int64(0), int64(0), int64(1))
	f.Add(MaxMinorUnits, int64(1), int64(math.MaxInt64))
	f.Add(-MaxMinorUnits, int64(-1), int64(2))
	f.Add(int64(3518437208883200), int64(2), int64(3))
	f.Fuzz(func(t *testing.T, aRaw, bRaw, divisor int64) {
		a, errA := NewMinor(aRaw)
		if errA != nil {
			if aRaw >= -MaxMinorUnits && aRaw <= MaxMinorUnits {
				t.Fatalf("NewMinor(%d) failed inside bounds: %v", aRaw, errA)
			}
			return
		}
		if a.Negate().Negate() != a {
			t.Fatalf("Negate involution failed for %d", a.Cents())
		}
		zero, err := a.Add(a.Negate())
		if err != nil || zero.Cents() != 0 {
			t.Fatalf("a + (-a) != 0 for %d: %d, %v", a.Cents(), zero.Cents(), err)
		}
		if b, errB := NewMinor(bRaw); errB == nil {
			sumAB, errAB := a.Add(b)
			sumBA, errBA := b.Add(a)
			if (errAB == nil) != (errBA == nil) || (errAB == nil && sumAB != sumBA) {
				t.Fatalf("Add not commutative for (%d, %d)", a.Cents(), b.Cents())
			}
			if errAB == nil {
				back, errSub := sumAB.Sub(b)
				if errSub != nil || back != a {
					t.Fatalf("(a+b)-b != a for (%d, %d): %d, %v", a.Cents(), b.Cents(), back.Cents(), errSub)
				}
			}
		}
		q, errDiv := a.Divide(divisor)
		if divisor <= 0 {
			if errDiv == nil {
				t.Fatalf("Divide(%d) succeeded for non-positive divisor", divisor)
			}
			return
		}
		if errDiv != nil {
			t.Fatalf("Divide(%d, %d) failed unexpectedly: %v", a.Cents(), divisor, errDiv)
		}
		qNeg, errNeg := a.Negate().Divide(divisor)
		if errNeg != nil || qNeg != q.Negate() {
			t.Fatalf("Divide odd symmetry failed for (%d, %d): %d vs %d", a.Cents(), divisor, qNeg.Cents(), q.Negate().Cents())
		}
	})
}
