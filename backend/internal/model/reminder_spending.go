package model

const (
	SpendingPolicyVersionLegacy  = 0
	SpendingPolicyVersionPayment = 1

	PrincipalSpendingRepayment = "repayment"
	PrincipalSpendingOnPayment = "on_payment"

	InterestSpendingNewExpense      = "new_expense"
	InterestSpendingAlreadyRecorded = "already_recorded"
)

// Empty retains the unconfirmed legacy default; account binding implies no mode.
func IsValidPrincipalSpendingMode(mode string) bool {
	return mode == "" || mode == PrincipalSpendingRepayment || mode == PrincipalSpendingOnPayment
}

func IsValidInterestSpendingMode(mode string) bool {
	return mode == "" || mode == InterestSpendingNewExpense || mode == InterestSpendingAlreadyRecorded
}
