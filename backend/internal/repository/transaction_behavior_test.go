package repository

import (
	"context"
	"errors"
	"reflect"
	"testing"
	"time"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
	"gorm.io/gorm"
)

func TestTransactionFilterBoundariesAndStablePagination(t *testing.T) {
	repos, owner, other := newBehaviorFixture(t)
	for _, account := range []model.Account{
		{ID: "wallet", UserID: owner.ID, Name: "Wallet", Type: "cash"},
		{ID: "destination", UserID: owner.ID, Name: "Bank", Type: "bank"},
		{ID: "foreign", UserID: other.ID, Name: "Other", Type: "cash"},
	} {
		if err := repos.Account.Create(&account); err != nil {
			t.Fatal(err)
		}
	}
	start := time.Date(2026, 6, 1, 0, 0, 0, 0, time.UTC)
	end := start.Add(24 * time.Hour)
	created := start.Add(time.Hour)
	destination := "destination"
	rows := []model.Transaction{
		{ID: "a-start", UserID: owner.ID, TransactionDate: start, Amount: 100, CreatedAt: created},
		{ID: "b-end", UserID: owner.ID, TransactionDate: end, Amount: 200, CreatedAt: created},
		{ID: "c-end", UserID: owner.ID, TransactionDate: end, Amount: 200, CreatedAt: created},
		{ID: "d-newer", UserID: owner.ID, TransactionDate: end, Amount: 200, CreatedAt: created.Add(time.Second)},
		{ID: "before", UserID: owner.ID, TransactionDate: start.Add(-time.Nanosecond), Amount: 100},
		{ID: "after", UserID: owner.ID, TransactionDate: end.Add(time.Nanosecond), Amount: 100},
		{ID: "too-small", UserID: owner.ID, TransactionDate: start, Amount: 99},
		{ID: "too-large", UserID: owner.ID, TransactionDate: end, Amount: 201},
		{ID: "foreign", UserID: other.ID, TransactionDate: end, Amount: 200, ToAccountID: &destination},
		{ID: "system", UserID: owner.ID, TransactionDate: end, Amount: 200, Source: "system"},
		{ID: "deleted", UserID: owner.ID, TransactionDate: end, Amount: 200},
	}
	for i := range rows {
		rows[i].Type, rows[i].AccountID = "expense", "wallet"
		if rows[i].UserID == other.ID {
			rows[i].AccountID = "foreign"
		}
		if err := repos.Transaction.Create(&rows[i]); err != nil {
			t.Fatal(err)
		}
	}
	if err := repos.Transaction.Delete("deleted"); err != nil {
		t.Fatal(err)
	}
	min, max := money.Amount(100), money.Amount(200)
	f := TransactionFilter{UserID: owner.ID, StartDate: &start, EndDate: &end, MinAmount: &min, MaxAmount: &max, Type: "expense", PageSize: 2}
	for page, want := range [][]string{{"d-newer", "c-end"}, {"b-end", "a-start"}, {}} {
		f.Page = page + 1
		list, total, err := repos.Transaction.List(f)
		if err != nil || total != 4 {
			t.Fatalf("page=%d total=%d err=%v", f.Page, total, err)
		}
		ids := make([]string, 0, len(list))
		for _, row := range list {
			ids = append(ids, row.ID)
		}
		if !reflect.DeepEqual(ids, want) {
			t.Fatalf("page=%d ids=%v want=%v", f.Page, ids, want)
		}
		summary, err := repos.Transaction.FilterSummary(f)
		if err != nil || summary == nil || summary.Income != 0 || summary.Expense != 700 || summary.Net != -700 {
			t.Fatalf("pagination/boundary changed summary: %+v %v", summary, err)
		}
	}
	// OR on transfer destination must stay inside the user predicate.
	f.AccountID, f.Page = destination, 1
	if list, total, err := repos.Transaction.List(f); err != nil || total != 0 || len(list) != 0 {
		t.Fatalf("foreign destination escaped user predicate: %+v total=%d err=%v", list, total, err)
	}
	transfer := &model.Transaction{ID: "owned-transfer", UserID: owner.ID, AccountID: "wallet", ToAccountID: &destination, Type: "transfer", Amount: 150, TransactionDate: start}
	if err := repos.Transaction.Create(transfer); err != nil {
		t.Fatal(err)
	}
	f.Type = ""
	if list, total, err := repos.Transaction.List(f); err != nil || total != 1 || len(list) != 1 || list[0].ID != transfer.ID || list[0].ToAccount == nil || list[0].ToAccount.Name != "Bank" {
		t.Fatalf("destination filter/preload=%+v total=%d err=%v", list, total, err)
	}
}

func TestTransactionConditionalDeleteChecksOwnerRevisionAndRollback(t *testing.T) {
	repos, owner, other := newBehaviorFixture(t)
	db := repos.Transaction.DB()
	if err := repos.Account.Create(&model.Account{ID: "wallet", UserID: owner.ID, Name: "Wallet", Type: "cash"}); err != nil {
		t.Fatal(err)
	}
	row := &model.Transaction{ID: "delete-cas", UserID: owner.ID, AccountID: "wallet", Type: "expense", Amount: 1234, TransactionDate: time.Now()}
	if err := repos.Transaction.Create(row); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name string
		user uint
		at   time.Time
	}{{"foreign", other.ID, row.UpdatedAt}, {"stale", owner.ID, row.UpdatedAt.Add(-time.Second)}} {
		t.Run(tc.name, func(t *testing.T) {
			if affected, err := repos.Transaction.DeleteForUserWithDB(db, row.ID, tc.user, tc.at); err != nil || affected != 0 {
				t.Fatalf("conditional delete affected=%d err=%v", affected, err)
			}
		})
	}
	abort := errors.New("balance reversal failed")
	err := db.Transaction(func(tx *gorm.DB) error {
		affected, err := repos.Transaction.DeleteForUserWithDB(tx, row.ID, owner.ID, row.UpdatedAt)
		if err != nil {
			return err
		}
		if affected != 1 {
			t.Fatalf("matching snapshot affected=%d", affected)
		}
		return abort
	})
	if !errors.Is(err, abort) {
		t.Fatal(err)
	}
	stored, err := repos.Transaction.GetByID(row.ID)
	if err != nil || stored.Amount != 1234 || !stored.UpdatedAt.Equal(row.UpdatedAt) {
		t.Fatalf("rollback/failed CAS changed transaction: %+v %v", stored, err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if affected, err := repos.Transaction.DeleteForUserWithDB(db.WithContext(ctx), row.ID, owner.ID, row.UpdatedAt); !errors.Is(err, context.Canceled) || affected != 0 {
		t.Fatalf("cancelled delete affected=%d err=%v", affected, err)
	}
	if affected, err := repos.Transaction.DeleteForUserWithDB(db, row.ID, owner.ID, row.UpdatedAt); err != nil || affected != 1 {
		t.Fatalf("current snapshot delete affected=%d err=%v", affected, err)
	}
	if _, err := repos.Transaction.GetByID(row.ID); !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatalf("deleted transaction still visible: %v", err)
	}
	if affected, err := repos.Transaction.DeleteForUserWithDB(db, row.ID, owner.ID, row.UpdatedAt); err != nil || affected != 0 {
		t.Fatalf("delete replay affected=%d err=%v", affected, err)
	}
	var history model.Transaction
	if err := db.Unscoped().First(&history, "id = ?", row.ID).Error; err != nil || !history.DeletedAt.Valid || history.Amount != 1234 {
		t.Fatalf("conditional delete destroyed history: %+v %v", history, err)
	}
}
