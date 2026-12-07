package service

import (
	"errors"
	"testing"

	"gorm.io/gorm"
)

func TestLendingIntegerZeroClampStillRejectsLostComparison(t *testing.T) {
	txSvc, repos, owner := newTransactionTestService(t)
	cash := createAccountForTest(t, repos, owner, 1000)
	loan, err := newLendingTestService(repos).Create(owner, CreateLendingRequest{
		Type: "lend_out", ContactName: "Zero clamp comparison", Principal: 100,
		LendDate: "2026-11-06", AccountID: &cash, CreateTransaction: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	db := repos.Transaction.DB()
	if err := db.Exec("UPDATE lendings SET current_balance_cents = 0 WHERE id = ?", loan.ID).Error; err != nil {
		t.Fatal(err)
	}
	before := lendingIntegerSnapshot(t, db, owner)
	observed := false
	const callback = "test:zero-clamp-lost-comparison"
	if err := db.Callback().Update().Before("gorm:update").Register(callback, func(query *gorm.DB) {
		if observed || query.Statement.Table != "lendings" {
			return
		}
		observed = true
		if err := query.Session(&gorm.Session{NewDB: true}).
			Exec("UPDATE lendings SET total_repaid_cents = 1 WHERE id = ?", loan.ID).Error; err != nil {
			query.AddError(err)
		}
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Callback().Update().Remove(callback) })
	id := findLendingTransactionIDs(t, repos, owner, loan.ID)[0]
	if err := txSvc.Delete(id, owner); !observed || !errors.Is(err, ErrConcurrentBalanceUpdate) {
		t.Fatalf("zero clamp bypassed a lost comparison: observed=%v err=%v", observed, err)
	}
	lendingIntegerUnchanged(t, db, owner, before)
}
