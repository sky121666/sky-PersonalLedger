package service

import (
	"testing"
	"time"

	"github.com/sky/personal-ledger/internal/model"
)

func TestNetWorthDeleteRejectsUnsettledLendingWithoutChangingHistory(t *testing.T) {
	for _, kind := range []string{"lend_out", "borrow_in"} {
		t.Run(kind, func(t *testing.T) {
			_, repos, owner := newTransactionTestService(t)
			svc := newLendingTestService(repos)
			accountID := createAccountForTest(t, repos, owner, 1000)
			lending, err := svc.Create(owner, CreateLendingRequest{
				Type: kind, ContactName: "Net worth fixture", Principal: 300,
				LendDate: time.Now().Format(time.RFC3339), AccountID: &accountID,
				CreateTransaction: true,
			})
			if err != nil {
				t.Fatal(err)
			}
			if err := svc.Delete(lending.ID, owner); err == nil {
				t.Fatal("delete accepted a nonzero lending balance")
			}
			var stored model.Lending
			if err := repos.Transaction.DB().First(&stored, "id = ?", lending.ID).Error; err != nil {
				t.Fatalf("rejected delete removed the lending: %v", err)
			}
			if stored.CurrentBalance != 300 {
				t.Fatalf("rejected delete changed balance: %v", stored.CurrentBalance)
			}
			if ids := findLendingTransactionIDs(t, repos, owner, lending.ID); len(ids) != 1 {
				t.Fatalf("rejected delete changed original transactions: %v", ids)
			}
		})
	}
}

func TestNetWorthDeleteAllowsZeroBalanceAndPreservesRepaymentHistory(t *testing.T) {
	_, repos, owner := newTransactionTestService(t)
	svc := newLendingTestService(repos)
	lending, err := svc.Create(owner, CreateLendingRequest{
		Type: "lend_out", ContactName: "Cleared fixture", Principal: 300,
		LendDate: time.Now().Format(time.RFC3339),
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.RecordRepayment(lending.ID, owner, RecordRepaymentRequest{
		Amount: 300, RecordDate: time.Now().Format(time.RFC3339),
	}); err != nil {
		t.Fatal(err)
	}
	if err := svc.Delete(lending.ID, owner); err != nil {
		t.Fatalf("delete zero balance: %v", err)
	}
	records, err := repos.Lending.GetRecordsByLendingID(lending.ID)
	if err != nil || len(records) != 1 {
		t.Fatalf("delete lost repayment history: count=%d err=%v", len(records), err)
	}
}

func TestNetWorthRollbackAfterZeroBalanceDeletionKeepsLegacyBalancePending(t *testing.T) {
	txSvc, repos, owner := newTransactionTestService(t)
	db := repos.Transaction.DB()
	if err := db.AutoMigrate(&model.NetWorthDecision{}); err != nil {
		t.Fatal(err)
	}
	svc := newLendingTestService(repos)
	accountID := createAccountForTest(t, repos, owner, 1000)
	row, err := svc.Create(owner, CreateLendingRequest{
		Type: "lend_out", ContactName: "Rollback fixture", Principal: 300,
		LendDate: time.Now().Format(time.RFC3339), AccountID: &accountID, CreateTransaction: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.RecordRepayment(row.ID, owner, RecordRepaymentRequest{
		Amount: 300, RecordDate: time.Now().Format(time.RFC3339), AccountID: &accountID, CreateTransaction: true,
	}); err != nil {
		t.Fatal(err)
	}
	record := requireSingleLendingRecord(t, repos, row.ID)
	if err := svc.Delete(row.ID, owner); err != nil {
		t.Fatal(err)
	}
	if err := txSvc.Delete(*record.TransactionID, owner); err != nil {
		t.Fatalf("existing historical rollback was blocked: %v", err)
	}
	value := currentNetWorth(t, NewNetWorthService(db), owner)
	item := candidateFor(t, value, row.ID)
	if !item.Deleted || item.Amount == nil || *item.Amount != 300 || item.Decision != model.NetWorthPending ||
		value.ExtendedNetWorth != nil || value.AccountNetAssets != 700 {
		t.Fatalf("rollback debt silently disappeared or recounted history: %+v item=%+v", value, item)
	}
}
