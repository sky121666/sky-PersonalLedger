package money

import "testing"

func TestMinorArithmeticKeepsExactHighCents(t *testing.T) {
	left, err := NewMinor(9007199254740989)
	if err != nil {
		t.Fatal(err)
	}
	two, _ := NewMinor(2)
	maximum, err := left.Add(two)
	if err != nil || maximum.Cents() != 9007199254740991 {
		t.Fatalf("exact high sum = %d, %v", maximum.Cents(), err)
	}
	if _, err := maximum.Add(two); err == nil {
		t.Fatal("positive overflow accepted")
	}
	if _, err := maximum.Negate().Sub(two); err == nil {
		t.Fatal("negative overflow accepted")
	}
	difference, err := maximum.Sub(left)
	if err != nil || difference.Cents() != 2 {
		t.Fatalf("exact high difference = %d, %v", difference.Cents(), err)
	}
	for _, invalid := range []int64{9007199254740992, -9007199254740992} {
		if _, err := NewMinor(invalid); err == nil {
			t.Errorf("out-of-range minor units %d accepted", invalid)
		}
	}
}

func TestMinorDivisionRoundsTiesAwayFromZero(t *testing.T) {
	for _, tc := range []struct{ cents, divisor, want int64 }{
		{100, 8, 13}, {-100, 8, -13}, {99, 8, 12}, {-99, 8, -12},
		{1, 9223372036854775807, 0}, {0, 1, 0},
	} {
		value, _ := NewMinor(tc.cents)
		got, err := value.Divide(tc.divisor)
		if err != nil || got.Cents() != tc.want {
			t.Errorf("%d/%d = %d, %v; want %d", tc.cents, tc.divisor, got.Cents(), err, tc.want)
		}
	}
	for _, divisor := range []int64{0, -1} {
		if _, err := (Minor{}).Divide(divisor); err == nil {
			t.Errorf("invalid divisor %d accepted", divisor)
		}
	}
}
