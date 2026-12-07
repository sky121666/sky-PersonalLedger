package repository

import (
	"context"
	"errors"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/sky/personal-ledger/internal/model"
)

func TestAccountReorderFailureRollsBackEarlierUpdates(t *testing.T) {
	repos, owner, _ := newBehaviorFixture(t)
	for _, row := range []model.Account{
		{ID: "first", UserID: owner.ID, Name: "First", Type: "cash", SortOrder: 5},
		{ID: "second", UserID: owner.ID, Name: "Second", Type: "cash", SortOrder: 6},
	} {
		if err := repos.Account.Create(&row); err != nil {
			t.Fatal(err)
		}
	}
	db := repos.Account.DB()
	mustBehaviorExec(t, db, `CREATE TRIGGER reject_reorder BEFORE UPDATE OF sort_order ON accounts WHEN OLD.id = 'first' BEGIN SELECT RAISE(ABORT, 'reorder storage rejected'); END`)
	if err := repos.Account.UpdateSortOrder(owner.ID, []string{"second", "first"}); err == nil || !strings.Contains(err.Error(), "reorder storage rejected") {
		t.Fatalf("reorder error lost: %v", err)
	}
	rows, err := repos.Account.GetByUserID(owner.ID, false)
	if err != nil || len(rows) != 2 || rows[0].ID != "first" || rows[0].SortOrder != 5 || rows[1].ID != "second" || rows[1].SortOrder != 6 {
		t.Fatalf("reorder partially committed: %+v %v", rows, err)
	}
	mustBehaviorExec(t, db, `DROP TRIGGER reject_reorder`)
	if err := repos.Account.UpdateSortOrder(owner.ID, []string{"second", "first"}); err != nil {
		t.Fatal(err)
	}
	rows, err = repos.Account.GetByUserID(owner.ID, false)
	if err != nil || len(rows) != 2 || rows[0].ID != "second" || rows[0].SortOrder != 0 || rows[1].ID != "first" || rows[1].SortOrder != 1 {
		t.Fatalf("recovered reorder did not persist: %+v %v", rows, err)
	}
}

func TestCancelledRepositoryOperationsPropagateCancellationWithoutMutation(t *testing.T) {
	repos, owner, _ := newBehaviorFixture(t)
	account := &model.Account{ID: "wallet", UserID: owner.ID, Name: "Wallet", Type: "cash"}
	category := &model.Category{ID: "food", UserID: owner.ID, Name: "Food", Type: "expense"}
	template := &model.QuickTemplate{ID: "lunch", UserID: owner.ID, Name: "Lunch", Type: "expense", Amount: 100}
	if err := repos.Account.Create(account); err != nil {
		t.Fatal(err)
	}
	if err := repos.Category.Create(category); err != nil {
		t.Fatal(err)
	}
	if err := repos.Template.Create(template); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	db := repos.Account.DB().WithContext(ctx)
	interrupted := NewRepositories(db)
	for name, call := range map[string]func() error{
		"account metadata": func() error {
			return interrupted.Account.UpdateMetadataForUser(account.ID, owner.ID, map[string]any{"name": "Changed"})
		},
		"category metadata": func() error {
			changed := *category
			changed.Name = "Changed"
			return interrupted.Category.Update(&changed)
		},
		"template usage":    func() error { return interrupted.Template.IncrementUsageWithDB(db, template.ID, owner.ID, time.Now()) },
		"template deletion": func() error { return interrupted.Template.DeleteForUser(template.ID, owner.ID) },
		"audit creation": func() error {
			return interrupted.AccountLog.Create(&CreateAccountLogRequest{UserID: owner.ID, AccountID: account.ID, Type: "income", Amount: 100, BalanceAfter: 100})
		},
	} {
		t.Run(name, func(t *testing.T) {
			if err := call(); !errors.Is(err, context.Canceled) {
				t.Fatalf("lost cancellation: %v", err)
			}
		})
	}
	storedAccount, err := repos.Account.GetByID(account.ID)
	if err != nil || storedAccount.Name != "Wallet" || !storedAccount.UpdatedAt.Equal(account.UpdatedAt) {
		t.Fatalf("cancelled metadata changed account: %+v %v", storedAccount, err)
	}
	storedCategory, err := repos.Category.GetByID(category.ID)
	if err != nil || storedCategory.Name != "Food" {
		t.Fatalf("cancelled metadata changed category: %+v %v", storedCategory, err)
	}
	storedTemplate, err := repos.Template.GetByID(template.ID)
	if err != nil || storedTemplate.UsedCount != 0 || storedTemplate.LastUsedAt != nil {
		t.Fatalf("cancelled writes changed template: %+v %v", storedTemplate, err)
	}
	logs, total, err := repos.AccountLog.GetByUserID(owner.ID, 1, 10)
	if err != nil || total != 0 || len(logs) != 0 {
		t.Fatalf("cancelled write added audit rows: %+v %d %v", logs, total, err)
	}
	for name, call := range map[string]func() ([]model.AccountLog, int64, error){
		"account audit": func() ([]model.AccountLog, int64, error) {
			return interrupted.AccountLog.GetByAccountID(owner.ID, account.ID, 1, 10)
		},
		"user audit": func() ([]model.AccountLog, int64, error) { return interrupted.AccountLog.GetByUserID(owner.ID, 1, 10) },
	} {
		t.Run(name, func(t *testing.T) {
			rows, count, err := call()
			if !errors.Is(err, context.Canceled) || rows != nil || count != 0 {
				t.Fatalf("audit read reported successful empty data: %+v %d %v", rows, count, err)
			}
		})
	}
	if years, err := interrupted.Transaction.DistinctStatisticsYears(owner.ID); !errors.Is(err, context.Canceled) || years != nil {
		t.Fatalf("cancelled statistics reported empty success: %+v %v", years, err)
	}
}

func TestAccountDeletionReferenceFailurePreservesAccount(t *testing.T) {
	repos, owner, _ := newBehaviorFixture(t)
	account := &model.Account{ID: "referenced", UserID: owner.ID, Name: "Wallet", Type: "cash"}
	if err := repos.Account.Create(account); err != nil {
		t.Fatal(err)
	}
	before, err := repos.Account.GetByID(account.ID)
	if err != nil {
		t.Fatal(err)
	}
	mustBehaviorExec(t, repos.Account.DB(), `DROP TABLE account_logs`)
	if err := repos.Account.DeleteForUserIfBalanceAllows(account.ID, owner.ID); err == nil || !strings.Contains(err.Error(), "account_logs") {
		t.Fatalf("failed reference check approved deletion: %v", err)
	}
	after, err := repos.Account.GetByID(account.ID)
	if err != nil || !reflect.DeepEqual(before, after) {
		t.Fatalf("failed reference check changed account: %+v %v", after, err)
	}
}
