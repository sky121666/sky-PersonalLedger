package service

import (
	"time"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
)

// Fingerprints describe portable economic state. Owner IDs, loaded associations
// and display fields are not part of source identity across backup restoration.
type netWorthIdentity struct {
	Kind      string
	ID        string
	AccountID string
	CreatedAt string
	UpdatedAt string
	DeletedAt string
}

func netWorthStamp(value time.Time) string {
	if value.IsZero() {
		return ""
	}
	return value.UTC().Format(time.RFC3339Nano)
}

func netWorthReference(value *string) string {
	if value == nil {
		return ""
	}
	return *value
}

func netWorthOptionalCents(value *money.Amount) *int64 {
	if value == nil {
		return nil
	}
	cents := value.Cents()
	return &cents
}

func netWorthAccountRevision(row model.Account) string {
	return netWorthDigest(struct {
		netWorthIdentity
		AccountType      string
		DebtTrackingMode string
		Balance          int64
		UnplannedDebt    int64
		UnappliedPayment int64
		UnclassifiedDebt int64
	}{
		netWorthIdentity: netWorthIdentity{Kind: "net-worth-account-v1", ID: row.ID,
			CreatedAt: netWorthStamp(row.CreatedAt), UpdatedAt: netWorthStamp(row.UpdatedAt),
			DeletedAt: deletedNetWorthStamp(row.DeletedAt.Valid, row.DeletedAt.Time)},
		AccountType: row.Type, DebtTrackingMode: row.DebtTrackingMode, Balance: row.CurrentBalance.Cents(),
		UnplannedDebt: row.UnplannedDebt.Cents(), UnappliedPayment: row.UnappliedPayment.Cents(),
		UnclassifiedDebt: row.DebtUnclassified.Cents(),
	})
}

func netWorthLendingRevision(row model.Lending) string {
	return netWorthDigest(struct {
		netWorthIdentity
		LendingType string
		Principal   int64
		Balance     int64
		TotalRepaid int64
		IsSettled   bool
	}{
		netWorthIdentity: netWorthIdentity{Kind: "net-worth-lending-v1", ID: row.ID,
			AccountID: netWorthReference(row.AccountID), CreatedAt: netWorthStamp(row.CreatedAt),
			UpdatedAt: netWorthStamp(row.UpdatedAt), DeletedAt: deletedNetWorthStamp(row.DeletedAt.Valid, row.DeletedAt.Time)},
		LendingType: row.Type, Principal: row.Principal.Cents(), Balance: row.CurrentBalance.Cents(),
		TotalRepaid: row.TotalRepaid.Cents(), IsSettled: row.IsSettled,
	})
}

func netWorthPlanRevision(row model.DebtPlan) string {
	return netWorthDigest(struct {
		netWorthIdentity
		OriginalPrincipal int64
		OpeningPrincipal  int64
		PrincipalBalance  int64
		InterestBalance   int64
		PrincipalPaid     int64
		InterestPaid      int64
		Status            string
		Version           uint64
	}{
		netWorthIdentity: netWorthIdentity{Kind: "net-worth-plan-v1", ID: row.ID,
			AccountID: netWorthReference(row.AccountID), CreatedAt: netWorthStamp(row.CreatedAt), UpdatedAt: netWorthStamp(row.UpdatedAt)},
		OriginalPrincipal: row.OriginalPrincipal.Cents(), OpeningPrincipal: row.OpeningPrincipal.Cents(),
		PrincipalBalance: row.PrincipalBalance.Cents(), InterestBalance: row.InterestBalance.Cents(),
		PrincipalPaid: row.PrincipalPaid.Cents(), InterestPaid: row.InterestPaid.Cents(), Status: row.Status, Version: row.Version,
	})
}

func netWorthReminderRevision(row model.Reminder) string {
	return netWorthDigest(struct {
		netWorthIdentity
		Principal    *int64
		Balance      *int64
		TotalPaid    int64
		InterestPaid int64
		PaidOffAt    string
	}{
		netWorthIdentity: netWorthIdentity{Kind: "net-worth-reminder-v1", ID: row.ID,
			AccountID: netWorthReference(row.AccountID), CreatedAt: netWorthStamp(row.CreatedAt),
			UpdatedAt: netWorthStamp(row.UpdatedAt), DeletedAt: deletedNetWorthStamp(row.DeletedAt.Valid, row.DeletedAt.Time)},
		Principal: netWorthOptionalCents(row.Principal), Balance: netWorthOptionalCents(row.CurrentBalance),
		TotalPaid: row.TotalPaid.Cents(), InterestPaid: row.InterestPaid.Cents(),
		PaidOffAt: optionalNetWorthStamp(row.PaidOffAt),
	})
}

func deletedNetWorthStamp(valid bool, value time.Time) string {
	if !valid {
		return ""
	}
	return netWorthStamp(value)
}

func optionalNetWorthStamp(value *time.Time) string {
	if value == nil {
		return ""
	}
	return netWorthStamp(*value)
}
