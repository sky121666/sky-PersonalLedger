package model

// Home preset values control which panel the home screen opens with. The set
// is deliberately small and closed: it is persisted as a constrained column on
// users and validated again when the dedicated update endpoint is called.
const (
	HomePresetOverview     = "overview"
	HomePresetBudget       = "budget"
	HomePresetTransactions = "transactions"
)

// IsValidHomePreset reports whether value is one of the accepted home presets.
func IsValidHomePreset(value string) bool {
	switch value {
	case HomePresetOverview, HomePresetBudget, HomePresetTransactions:
		return true
	default:
		return false
	}
}
