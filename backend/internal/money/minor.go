package money

// MaxMinorUnits preserves the existing exact-cent range and wire contract.
const MaxMinorUnits int64 = maxExactCents

// Minor is a validated integer minor-unit value. Its zero value is zero money;
// callers cannot construct an invalid value or perform unchecked arithmetic.
// Amount remains the legacy decimal DTO/SQL adapter during module migration.
type Minor struct {
	cents int64
}

func NewMinor(cents int64) (Minor, error) {
	if cents > MaxMinorUnits || cents < -MaxMinorUnits {
		return Minor{}, errInvalidMoney
	}
	return Minor{cents: cents}, nil
}

func (m Minor) Cents() int64 { return m.cents }

func (m Minor) Add(other Minor) (Minor, error) {
	// Both operands are bounded by 2^53-1, so their sum cannot overflow int64.
	return NewMinor(m.cents + other.cents)
}

func (m Minor) Sub(other Minor) (Minor, error) {
	return NewMinor(m.cents - other.cents)
}

func (m Minor) Negate() Minor { return Minor{cents: -m.cents} }

func (m Minor) Divide(divisor int64) (Minor, error) {
	if divisor <= 0 {
		return Minor{}, errInvalidMoney
	}
	quotient, remainder := m.cents/divisor, m.cents%divisor
	if remainder < 0 {
		remainder = -remainder
	}
	if remainder*2 >= divisor {
		if m.cents < 0 {
			quotient--
		} else {
			quotient++
		}
	}
	return NewMinor(quotient)
}
