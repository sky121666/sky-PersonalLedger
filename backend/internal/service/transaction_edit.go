package service

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"time"

	"github.com/sky/personal-ledger/internal/model"
)

var (
	ErrTransactionRevisionRequired = errors.New("transaction edit revision required")
	ErrTransactionEditConflict     = errors.New("transaction changed since it was read")
)

// Both metadata PATCH and full PUT must advance the stored version, including
// rapid edits within one database clock tick and wall-clock rollback.
func nextTransactionEditTime(now, previous time.Time) time.Time {
	next := now.UTC().Truncate(time.Millisecond)
	if !next.After(previous) {
		next = previous.UTC().Truncate(time.Millisecond).Add(time.Millisecond)
	}
	return next
}

// TransactionEditVersion is a derived snapshot of the stored transaction, not
// the hydrated associations (account balances/category names may change without
// changing this transaction). Never derive it from the client's rounded form.
// There is no schema state; changing this encoding safely expires open drafts.
func TransactionEditVersion(tx *model.Transaction) string {
	snapshot := struct {
		ID, AccountID, Type, Date, Remark, Images, Tags, Source                string
		UserID                                                                 uint
		CategoryID, ToAccountID, MemberID, PaidByMemberID                      *string
		DebtOperationID, ReminderID, LendingID, RecurringID, ImportFingerprint *string
		AmountCents, PrincipalCents, InterestCents                             int64
		CreatedAt, UpdatedAt                                                   string
		SpendingPolicyVersion                                                  int    `json:",omitempty"`
		SpendingAmountCents                                                    *int64 `json:",omitempty"`
		PrincipalSpendingMode                                                  string `json:",omitempty"`
		InterestSpendingMode                                                   string `json:",omitempty"`
	}{
		ID: tx.ID, UserID: tx.UserID, AccountID: tx.AccountID, CategoryID: tx.CategoryID,
		Type: tx.Type, AmountCents: tx.Amount.Cents(), PrincipalCents: tx.PrincipalAmount.Cents(), InterestCents: tx.InterestAmount.Cents(),
		Date: tx.TransactionDate.UTC().Format(time.RFC3339Nano), Remark: tx.Remark, Images: tx.Images, Tags: tx.Tags,
		ToAccountID: tx.ToAccountID, MemberID: tx.MemberID, PaidByMemberID: tx.PaidByMemberID, Source: tx.Source,
		DebtOperationID: tx.DebtOperationID, ReminderID: tx.ReminderID, LendingID: tx.LendingID,
		RecurringID: tx.RecurringID, ImportFingerprint: tx.ImportFingerprint,
		CreatedAt: tx.CreatedAt.UTC().Format(time.RFC3339Nano), UpdatedAt: tx.UpdatedAt.UTC().Format(time.RFC3339Nano),
		SpendingPolicyVersion: tx.SpendingPolicyVersion,
		PrincipalSpendingMode: tx.PrincipalSpendingMode, InterestSpendingMode: tx.InterestSpendingMode,
	}
	// Omitted fields preserve legacy confirmations. A non-nil zero still
	// identifies an explicit zero-consumption payment.
	if tx.SpendingAmount != nil {
		cents := tx.SpendingAmount.Cents()
		snapshot.SpendingAmountCents = &cents
	}
	// The snapshot contains only strings, integer values and string pointers,
	// so JSON encoding cannot fail or depend on map/association ordering.
	data, _ := json.Marshal(snapshot)
	digest := sha256.Sum256(data)
	return "tx1-" + hex.EncodeToString(digest[:])
}

// UpdateWithRevision is the mandatory conditional-write entry point for HTTP.
// Update keeps legacy in-process callers compatible; both compare any supplied
// revision under the financial write lock, before all mutation side effects.
func (s *TransactionService) UpdateWithRevision(id string, userID uint, req CreateTransactionRequest) (*model.Transaction, error) {
	return s.update(id, userID, req, true)
}
