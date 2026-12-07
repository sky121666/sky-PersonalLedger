package money

// FromMinor bridges an integer result to the legacy decimal model only when
// its existing JSON/SQL representation preserves every cent. Rejecting a value
// is safer than silently changing a persisted financial fact during migration.
func FromMinor(value Minor) (Amount, error) {
	amount := FromCents(value.Cents())
	roundTrip, err := amount.MinorUnits()
	if err != nil || roundTrip != value {
		return 0, errInvalidMoney
	}
	return amount, nil
}

func (a Amount) AddChecked(other Amount) (Amount, error) {
	left, err := a.MinorUnits()
	if err != nil {
		return 0, err
	}
	right, err := other.MinorUnits()
	if err != nil {
		return 0, err
	}
	result, err := left.Add(right)
	if err != nil {
		return 0, err
	}
	return FromMinor(result)
}

func (a Amount) SubChecked(other Amount) (Amount, error) {
	left, err := a.MinorUnits()
	if err != nil {
		return 0, err
	}
	right, err := other.MinorUnits()
	if err != nil {
		return 0, err
	}
	result, err := left.Sub(right)
	if err != nil {
		return 0, err
	}
	return FromMinor(result)
}

func (a Amount) DivideChecked(divisor int64) (Amount, error) {
	minor, err := a.MinorUnits()
	if err != nil {
		return 0, err
	}
	result, err := minor.Divide(divisor)
	if err != nil {
		return 0, err
	}
	return FromMinor(result)
}
