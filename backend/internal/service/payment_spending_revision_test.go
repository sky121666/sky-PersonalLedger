package service

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"testing"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
)

func TestPaymentSpendingRevisionTracksPolicyAndExplicitZero(t *testing.T) {
	zero, cent := money.Amount(0), money.Amount(0.01)
	base := model.Transaction{ID: "payment", Type: "expense", Amount: 1020, PrincipalAmount: 1000, InterestAmount: 20, Source: "reminder"}
	revision := TransactionEditVersion(&base)
	for _, change := range []struct {
		name   string
		mutate func(*model.Transaction)
	}{
		{"version", func(tx *model.Transaction) { tx.SpendingPolicyVersion = 1 }},
		{"explicit zero", func(tx *model.Transaction) { tx.SpendingAmount = &zero }},
		{"one cent", func(tx *model.Transaction) { tx.SpendingAmount = &cent }},
		{"principal mode", func(tx *model.Transaction) { tx.PrincipalSpendingMode = model.PrincipalSpendingRepayment }},
		{"interest mode", func(tx *model.Transaction) { tx.InterestSpendingMode = model.InterestSpendingNewExpense }},
	} {
		t.Run(change.name, func(t *testing.T) {
			next := base
			change.mutate(&next)
			if TransactionEditVersion(&next) == revision {
				t.Fatal("a changed consumption snapshot retained the old confirmation")
			}
		})
	}
	withZero, withCent := base, base
	withZero.SpendingAmount, withCent.SpendingAmount = &zero, &cent
	if TransactionEditVersion(&withZero) == TransactionEditVersion(&withCent) {
		t.Fatal("different cent contributions share a confirmation")
	}
}

func TestPaymentSpendingRevisionPreservesLegacyEncoding(t *testing.T) {
	legacy := `{"ID":"legacy","AccountID":"","Type":"expense","Date":"0001-01-01T00:00:00Z","Remark":"","Images":"","Tags":"","Source":"manual","UserID":1,"CategoryID":null,"ToAccountID":null,"MemberID":null,"PaidByMemberID":null,"DebtOperationID":null,"ReminderID":null,"LendingID":null,"RecurringID":null,"ImportFingerprint":null,"AmountCents":1000,"PrincipalCents":0,"InterestCents":0,"CreatedAt":"0001-01-01T00:00:00Z","UpdatedAt":"0001-01-01T00:00:00Z"}`
	digest := sha256.Sum256([]byte(legacy))
	tx := model.Transaction{ID: "legacy", UserID: 1, Type: "expense", Amount: 10, Source: "manual"}
	if actual, want := TransactionEditVersion(&tx), "tx1-"+hex.EncodeToString(digest[:]); actual != want {
		t.Fatalf("legacy confirmation changed: got %s want %s", actual, want)
	}
}

func TestPaymentSpendingRevisionRejectsStaleDeleteAfterPolicyRestore(t *testing.T) {
	txs, repos, owner := newTransactionTestService(t)
	reminders, _ := repaymentServices(repos)
	cash := createAccountForTest(t, repos, owner, 5000)
	credit := createTypedAccountForTest(t, repos, owner, "credit", 1000)
	reminder, err := reminders.Create(owner, CreateReminderRequest{Name: "Policy snapshot", PaymentDay: 15, AccountID: &credit})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := reminders.RecordPayment(reminder.ID, owner, RecordPaymentRequest{
		Amount: 1020, PrincipalAmount: 1000, InterestAmount: 20, AccountID: &cash,
		SpendingPolicyVersion: 1, PrincipalSpendingMode: model.PrincipalSpendingRepayment,
		InterestSpendingMode: model.InterestSpendingNewExpense,
	}); err != nil {
		t.Fatal(err)
	}
	payment, err := repos.Transaction.GetByID(findReminderTransactionID(t, repos, owner, reminder.ID))
	if err != nil {
		t.Fatal(err)
	}
	revision := TransactionEditVersion(payment)
	// A valid restored snapshot can preserve historical timestamps and raw cash
	// amounts while recording that the interest was already expensed.
	if err := repos.Transaction.DB().Model(payment).UpdateColumns(map[string]any{
		"spending_amount_cents": int64(0), "interest_spending_mode": model.InterestSpendingAlreadyRecorded,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := txs.DeleteWithRevision(payment.ID, owner, revision); !errors.Is(err, ErrTransactionEditConflict) {
		t.Fatalf("stale delete result=%v; want conflict", err)
	}
	cashAfter, _ := repos.Account.GetByID(cash)
	debtAfter, _ := repos.Account.GetByID(credit)
	if cashAfter.CurrentBalance != 3980 || debtAfter.CurrentBalance != 0 {
		t.Fatal("a rejected delete changed balances")
	}
}
