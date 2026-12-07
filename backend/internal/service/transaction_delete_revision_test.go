package service

import (
	"errors"
	"testing"
	"time"

	"github.com/sky/personal-ledger/internal/model"
	"gorm.io/gorm"
)

func TestTransactionDeleteRevisionBatchPreflightsBeforeAnyWrite(t *testing.T) {
	svc, repos, userID := newTransactionTestService(t)
	accountID := createAccountForTest(t, repos, userID, 1000)
	ids := []string{"a-confirmed", "z-stale"}
	revisions := map[string]string{}
	db := repos.Transaction.DB()
	for _, id := range ids {
		tx := &model.Transaction{ID: id, UserID: userID, AccountID: accountID,
			Type: "expense", Amount: 10, Source: "manual", TransactionDate: time.Now()}
		if err := repos.Transaction.Create(tx); err != nil {
			t.Fatal(err)
		}
		revisions[id] = TransactionEditVersion(tx)
	}
	revisions["z-stale"] = "outdated-confirmation"
	writes := 0
	callback := func(*gorm.DB) { writes++ }
	if err := db.Callback().Create().Before("gorm:create").Register("delete_revision_count", callback); err != nil {
		t.Fatal(err)
	}
	if err := db.Callback().Update().Before("gorm:update").Register("delete_revision_count", callback); err != nil {
		t.Fatal(err)
	}
	if err := db.Callback().Delete().Before("gorm:delete").Register("delete_revision_count", callback); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = db.Callback().Create().Remove("delete_revision_count")
		_ = db.Callback().Update().Remove("delete_revision_count")
		_ = db.Callback().Delete().Remove("delete_revision_count")
	})
	if err := svc.DeleteBatchWithRevisions(ids, userID, revisions); !errors.Is(err, ErrTransactionEditConflict) {
		t.Fatalf("stale batch error = %v", err)
	}
	if writes != 0 {
		t.Fatalf("stale batch started %d mutation callbacks before rejecting the confirmation", writes)
	}
}

func TestTransactionDeleteRevisionLostDeleteComparisonRollsBackReversal(t *testing.T) {
	svc, repos, userID := newTransactionTestService(t)
	accountID := createAccountForTest(t, repos, userID, 100)
	tx, err := svc.Create(userID, CreateTransactionRequest{
		Type: "expense", Amount: 10, AccountID: accountID, TransactionDate: "2026-11-03",
	})
	if err != nil {
		t.Fatal(err)
	}
	current, err := svc.GetByID(tx.ID, userID)
	if err != nil {
		t.Fatal(err)
	}
	db := repos.Transaction.DB()
	var logsBefore int64
	if err := db.Model(&model.AccountLog{}).Count(&logsBefore).Error; err != nil {
		t.Fatal(err)
	}
	// Simulate losing the final conditional delete after balance reversal.
	if err := db.Callback().Delete().Before("gorm:delete").Register("delete_revision_change", func(query *gorm.DB) {
		if query.Statement.Table == "transactions" {
			query.AddError(query.Session(&gorm.Session{NewDB: true}).Model(&model.Transaction{}).
				Where("id = ?", tx.ID).UpdateColumn("updated_at", current.UpdatedAt.Add(time.Second)).Error)
		}
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Callback().Delete().Remove("delete_revision_change") })
	if err := svc.DeleteWithRevision(tx.ID, userID, TransactionEditVersion(current)); !errors.Is(err, ErrTransactionEditConflict) {
		t.Fatalf("lost delete comparison error = %v", err)
	}
	account, err := repos.Account.GetByID(accountID)
	if err != nil || account.CurrentBalance != 90 {
		t.Fatalf("failed conditional delete changed balance: %+v %v", account, err)
	}
	stored, err := svc.GetByID(tx.ID, userID)
	if err != nil || TransactionEditVersion(stored) != TransactionEditVersion(current) {
		t.Fatalf("failed conditional delete changed transaction: %+v %v", stored, err)
	}
	var logsAfter int64
	if err := db.Model(&model.AccountLog{}).Count(&logsAfter).Error; err != nil {
		t.Fatal(err)
	}
	if logsAfter != logsBefore {
		t.Fatal("failed conditional delete committed reversal logs")
	}
}
