package model

import (
	"time"

	"github.com/sky/personal-ledger/internal/money"
)

// BudgetRevision records an allowance rule without rewriting earlier revisions.
type BudgetRevision struct {
	ID             string `gorm:"primaryKey;size:36" json:"id"`
	UserID         uint   `gorm:"not null;index" json:"user_id"`
	BudgetID       string `gorm:"size:36;not null;uniqueIndex:idx_budget_revisions_budget_revision,priority:1" json:"budget_id"`
	Revision       uint64 `gorm:"not null;uniqueIndex:idx_budget_revisions_budget_revision,priority:2" json:"revision"`
	EffectiveMonth string `gorm:"size:7;not null;index" json:"effective_month"`
	// Only an existing legacy scope may retain one explicitly marked trial month.
	LegacyTrialMonth string       `gorm:"size:7;not null;default:''" json:"legacy_trial_month,omitempty"`
	Amount           money.Amount `gorm:"column:amount_cents;not null" json:"amount"`
	AlertThreshold   int          `gorm:"not null" json:"alert_threshold"`
	IsActive         bool         `gorm:"not null" json:"is_active"`
	CreatedAt        time.Time    `json:"created_at"`
}
