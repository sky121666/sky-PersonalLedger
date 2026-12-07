package repository

import (
	"database/sql"
	"errors"
	"testing"
	"time"

	"github.com/sky/personal-ledger/internal/model"
	"gorm.io/gorm"
)

func TestBudgetDeleteLocksOwnerBeforeTransactionalScopeReads(t *testing.T) {
	repos, owner, _ := newRepositoryTestFixture(t)
	budget := &model.Budget{ID: "delete-lock-order", UserID: owner.ID, Amount: 100}
	if err := repos.Budget.Create(budget); err != nil {
		t.Fatal(err)
	}

	ownerLocked := false
	scopeReadBeforeLock := false
	const callback = "test:budget_delete_lock_order"
	if err := repos.Budget.db.Callback().Update().After("gorm:update").Register(callback, func(tx *gorm.DB) {
		if tx.Statement.Table == "users" && tx.Error == nil && tx.RowsAffected == 1 {
			ownerLocked = true
		}
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = repos.Budget.db.Callback().Update().Remove(callback) })
	if err := repos.Budget.db.Callback().Query().Before("gorm:query").Register(callback, func(tx *gorm.DB) {
		_, transactional := tx.Statement.ConnPool.(*sql.Tx)
		if transactional && tx.Statement.Table == "budgets" && !ownerLocked {
			scopeReadBeforeLock = true
		}
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = repos.Budget.db.Callback().Query().Remove(callback) })

	if err := repos.Budget.Delete(budget.ID); err != nil {
		t.Fatal(err)
	}
	if !ownerLocked || scopeReadBeforeLock {
		t.Fatalf("delete opened a scope snapshot before owner serialization: locked=%v early_read=%v", ownerLocked, scopeReadBeforeLock)
	}
	if _, err := repos.Budget.GetByID(budget.ID); !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatalf("unversioned budget was not deleted: %v", err)
	}
}

func TestBudgetRevisionLegacyWritesCannotBypassVersionedDuplicateScope(t *testing.T) {
	repos, owner, _ := newRepositoryTestFixture(t)
	legacy := &model.Budget{ID: "duplicate-a", UserID: owner.ID, Amount: 100}
	versioned := &model.Budget{ID: "duplicate-b", UserID: owner.ID, Amount: 200}
	for _, row := range []*model.Budget{legacy, versioned} {
		if err := repos.Budget.Create(row); err != nil {
			t.Fatal(err)
		}
	}
	if err := repos.Budget.db.Create(&model.BudgetRevision{
		ID: "duplicate-revision", UserID: owner.ID, BudgetID: versioned.ID,
		Revision: 1, EffectiveMonth: time.Now().Format("2006-01"), Amount: 300, AlertThreshold: 80, IsActive: true,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := repos.Budget.SetLegacyScope(owner.ID, nil, nil, 999, 80); !errors.Is(err, ErrBudgetUpgradeRequired) {
		t.Errorf("legacy write bypassed versioned scope via a duplicate anchor: %v", err)
	}
	legacy.Amount = 999
	if err := repos.Budget.Update(legacy); !errors.Is(err, ErrBudgetUpgradeRequired) {
		t.Errorf("direct update bypassed versioned scope via a duplicate anchor: %v", err)
	}
	if err := repos.Budget.Delete(legacy.ID); !errors.Is(err, ErrBudgetUpgradeRequired) {
		t.Errorf("legacy delete bypassed versioned scope via a duplicate anchor: %v", err)
	}
}
