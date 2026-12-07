package model

import "time"

const (
	NetWorthSourceAccount  = "account"
	NetWorthSourceLending  = "lending"
	NetWorthSourcePlan     = "debt_plan"
	NetWorthSourceReminder = "reminder"

	NetWorthPending     = "pending"
	NetWorthInclude     = "include"
	NetWorthRepresented = "represented"
)

// NetWorthDecision records a user declaration against a specific source state.
// Commands append revisions; a missing or stale declaration remains pending.
type NetWorthDecision struct {
	ID                    string    `gorm:"primaryKey;size:36" json:"id"`
	UserID                uint      `gorm:"not null;index;uniqueIndex:idx_net_worth_source_revision,priority:1" json:"user_id"`
	SourceType            string    `gorm:"size:24;not null;uniqueIndex:idx_net_worth_source_revision,priority:2" json:"source_type"`
	SourceID              string    `gorm:"size:36;not null;uniqueIndex:idx_net_worth_source_revision,priority:3" json:"source_id"`
	Revision              uint64    `gorm:"not null;uniqueIndex:idx_net_worth_source_revision,priority:4" json:"revision"`
	SourceRevision        string    `gorm:"size:64;not null" json:"source_revision"`
	Decision              string    `gorm:"size:20;not null" json:"decision"`
	RepresentedByType     string    `gorm:"size:24" json:"represented_by_type,omitempty"`
	RepresentedByID       string    `gorm:"size:36" json:"represented_by_id,omitempty"`
	RepresentedByRevision string    `gorm:"size:64" json:"represented_by_revision,omitempty"`
	CreatedAt             time.Time `gorm:"not null" json:"created_at"`
}
