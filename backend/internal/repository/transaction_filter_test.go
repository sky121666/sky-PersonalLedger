package repository

import (
	"errors"
	"reflect"
	"testing"
	"time"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
	"gorm.io/gorm"
)

func TestTransactionFiltersKeepListAndSummaryInSameScope(t *testing.T) {
	repos, owner, other := newRepositoryTestFixture(t)
	category, member, account := "food", "member", "wallet"
	if err := repos.Account.CreateBatch([]model.Account{{ID: account, UserID: owner.ID, Name: "Wallet", Type: "cash"}, {ID: "other-wallet", UserID: other.ID, Name: "Other", Type: "cash"}}); err != nil {
		t.Fatal(err)
	}
	if err := repos.Category.Create(&model.Category{ID: category, UserID: owner.ID, Name: "Food", Type: "expense"}); err != nil {
		t.Fatal(err)
	}
	if err := repos.FamilyMember.Create(&model.FamilyMember{ID: member, UserID: owner.ID, Name: "Member"}); err != nil {
		t.Fatal(err)
	}
	date := time.Date(2026, 10, 26, 12, 0, 0, 0, time.UTC)
	rows := []model.Transaction{
		{ID: "a", UserID: owner.ID, Type: "expense", Amount: 1000, CategoryID: &category, MemberID: &member, Tags: `["周末","周末&聚餐"]`},
		{ID: "b", UserID: owner.ID, Type: "income", Amount: 7500, Tags: `["周末"]`},
		{ID: "c", UserID: owner.ID, Type: "transfer", Amount: 9000, Tags: `["周末"]`},
		{ID: "system", UserID: owner.ID, Type: "expense", Amount: 9900, Tags: `["周末"]`, Source: "system"},
		{ID: "foreign", UserID: other.ID, Type: "expense", Amount: 9999, Tags: `["周末"]`},
		{ID: "deleted", UserID: owner.ID, Type: "expense", Amount: 8888, Tags: `["周末"]`},
	}
	for i := range rows {
		rows[i].AccountID, rows[i].TransactionDate = account, date
		if rows[i].UserID == other.ID {
			rows[i].AccountID = "other-wallet"
		}
		if err := repos.Transaction.Create(&rows[i]); err != nil {
			t.Fatal(err)
		}
	}
	if err := repos.Transaction.Delete("deleted"); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name            string
		filter          TransactionFilter
		total           int64
		income, expense money.Amount
	}{
		{"all matching pages", TransactionFilter{TagName: "周末"}, 3, 7500, 1000},
		{"one member", TransactionFilter{TagName: "周末", MemberID: member}, 1, 0, 1000},
		{"unassigned", TransactionFilter{TagName: "周末", UnassignedMember: true}, 2, 7500, 0},
		{"uncategorized", TransactionFilter{TagName: "周末", Uncategorized: true}, 2, 7500, 0},
		{"exact tag", TransactionFilter{TagName: "周末&聚餐"}, 1, 0, 1000},
		{"include system", TransactionFilter{TagName: "周末", IncludeSystem: true}, 4, 7500, 10900},
		{"no matches", TransactionFilter{TagName: "不存在"}, 0, 0, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := tc.filter
			f.UserID, f.PageSize = owner.ID, 1
			for page := 1; page <= int(tc.total)+1; page++ {
				f.Page = page
				list, total, err := repos.Transaction.List(f)
				if err != nil || total != tc.total {
					t.Fatalf("total=%d err=%v", total, err)
				}
				wantLength := 1
				if page > int(tc.total) {
					wantLength = 0
				}
				if len(list) != wantLength {
					t.Fatalf("page %d length=%d", page, len(list))
				}
				sum, err := repos.Transaction.FilterSummary(f)
				if err != nil {
					t.Fatal(err)
				}
				if sum.Income != tc.income || sum.Expense != tc.expense || sum.Net != tc.income.Sub(tc.expense) {
					t.Fatalf("page %d summary=%+v", page, sum)
				}
			}
		})
	}
}

func TestTransactionTagMatchesOnlyExactTopLevelString(t *testing.T) {
	repos, owner, _ := newRepositoryTestFixture(t)
	if err := repos.Account.Create(&model.Account{ID: "wallet", UserID: owner.ID, Name: "Wallet", Type: "cash"}); err != nil {
		t.Fatal(err)
	}
	for i, tags := range []string{`["菜"]`, `["蔬菜"]`, `"菜"`, `{"label":"菜"}`, `[["菜"]]`, `invalid`, `null`, `[1,true,"100%_\"新"]`} {
		row := model.Transaction{ID: string(rune('a' + i)), UserID: owner.ID, AccountID: "wallet", Type: "expense", Amount: 10, Tags: tags, TransactionDate: time.Now()}
		if err := repos.Transaction.Create(&row); err != nil {
			t.Fatal(err)
		}
	}
	for _, tc := range []struct{ tag, id string }{{"菜", "a"}, {`100%_"新`, "h"}} {
		list, total, err := repos.Transaction.List(TransactionFilter{UserID: owner.ID, TagName: tc.tag, Page: 1, PageSize: 20})
		if err != nil || total != 1 || len(list) != 1 || list[0].ID != tc.id {
			t.Fatalf("tag=%q list=%v total=%d err=%v", tc.tag, list, total, err)
		}
	}
}

func TestHistoricalCategoriesStayOwnedAndOutOfNewRecordOptions(t *testing.T) {
	repos, owner, other := newRepositoryTestFixture(t)
	for _, c := range []model.Category{
		{ID: "retired", UserID: owner.ID, Name: "旧餐饮", Type: "expense"},
		{ID: "active", UserID: owner.ID, Name: "工资", Type: "income"},
		{ID: "foreign", UserID: other.ID, Name: "其他人的分类", Type: "expense"},
	} {
		if err := repos.Category.Create(&c); err != nil {
			t.Fatal(err)
		}
	}
	if err := repos.Category.Delete("retired"); err != nil {
		t.Fatal(err)
	}
	active, err := repos.Category.GetByUserID(owner.ID, "")
	if err != nil || len(active) != 1 || active[0].ID != "active" {
		t.Fatalf("active=%v err=%v", active, err)
	}
	history, err := repos.Category.GetHistoricalByUserID(owner.ID, "expense")
	if err != nil || len(history) != 1 || history[0].ID != "retired" || !history[0].DeletedAt.Valid {
		t.Fatalf("history=%v err=%v", history, err)
	}
	history, err = repos.Category.GetHistoricalByUserID(owner.ID, "")
	if err != nil || len(history) != 2 {
		t.Fatalf("all history=%v err=%v", history, err)
	}
}

func TestAttachmentMetadataUpdateCannotCrossUsersOrChangeFinancialFields(t *testing.T) {
	repos, owner, other := newRepositoryTestFixture(t)
	if err := repos.Account.Create(&model.Account{ID: "wallet", UserID: owner.ID, Name: "Wallet", Type: "cash"}); err != nil {
		t.Fatal(err)
	}
	row := &model.Transaction{ID: "receipt", UserID: owner.ID, AccountID: "wallet", Type: "expense", Amount: 1350, Images: `["old.png"]`, TransactionDate: time.Now()}
	if err := repos.Transaction.Create(row); err != nil {
		t.Fatal(err)
	}
	before, err := repos.Transaction.GetByID(row.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err := repos.Transaction.UpdateImagesForUserWithDB(repos.Transaction.DB(), row.ID, other.ID, `["foreign.png"]`, time.Now()); err != nil {
		t.Fatal(err)
	}
	after, err := repos.Transaction.GetByID(row.ID)
	if err != nil || !reflect.DeepEqual(before, after) {
		t.Fatal("cross-user attachment write changed transaction", err)
	}
	revisionTime := time.Date(2026, 11, 1, 12, 0, 0, 0, time.UTC)
	if err := repos.Transaction.UpdateImagesForUserWithDB(repos.Transaction.DB(), row.ID, owner.ID, `["new.png"]`, revisionTime); err != nil {
		t.Fatal(err)
	}
	after, err = repos.Transaction.GetByID(row.ID)
	before.Images = `["new.png"]`
	before.UpdatedAt = revisionTime
	if err != nil || !reflect.DeepEqual(before, after) {
		t.Fatal("attachment update changed other transaction fields", err)
	}
}

func TestTransactionQueryFailureNeverReturnsSuccessfulEmptyResults(t *testing.T) {
	repos, owner, _ := newRepositoryTestFixture(t)
	sqlDB, err := repos.Transaction.DB().DB()
	if err != nil {
		t.Fatal(err)
	}
	if err = sqlDB.Close(); err != nil {
		t.Fatal(err)
	}
	if _, _, err := repos.Transaction.List(TransactionFilter{UserID: owner.ID, Page: 1, PageSize: 20}); err == nil {
		t.Fatal("list masked storage failure")
	}
	if sum, err := repos.Transaction.FilterSummary(TransactionFilter{UserID: owner.ID}); err == nil || sum != nil {
		t.Fatal("summary masked storage failure")
	}
}

type unsupportedTagDialect struct{ gorm.Dialector }

func (unsupportedTagDialect) Name() string { return "unsupported-test-dialect" }

func TestUnsupportedTagDialectFailsClosedForListAndSummary(t *testing.T) {
	repos, owner, _ := newRepositoryTestFixture(t)
	// This checks dispatch/fail-closed behavior, not MySQL/PostgreSQL SQL support.
	db := *repos.Transaction.DB()
	config := *db.Config
	config.Dialector = unsupportedTagDialect{config.Dialector}
	db.Config = &config
	repo := NewTransactionRepository(&db)
	filter := TransactionFilter{UserID: owner.ID, TagName: "周末", Page: 1, PageSize: 20}
	list, total, err := repo.List(filter)
	if !errors.Is(err, ErrTransactionTagFilterUnavailable) || list != nil || total != 0 {
		t.Fatalf("unsupported tag filter returned list=%v total=%d err=%v", list, total, err)
	}
	summary, err := repo.FilterSummary(filter)
	if !errors.Is(err, ErrTransactionTagFilterUnavailable) || summary != nil {
		t.Fatalf("unsupported tag filter returned summary=%v err=%v", summary, err)
	}
}

func TestTemplateWritesParticipateInCallerTransaction(t *testing.T) {
	repos, owner, other := newRepositoryTestFixture(t)
	db := repos.Transaction.DB()
	cancel := errors.New("cancelled")
	row := &model.QuickTemplate{ID: "atomic-template", UserID: owner.ID, Name: "采购", Type: "expense", Amount: 123}
	err := db.Transaction(func(tx *gorm.DB) error {
		if err := repos.Template.CreateWithDB(tx, row); err != nil {
			return err
		}
		if err := repos.Template.IncrementUsageWithDB(tx, row.ID, owner.ID, time.Now()); err != nil {
			return err
		}
		return cancel
	})
	if !errors.Is(err, cancel) {
		t.Fatal(err)
	}
	if _, err := repos.Template.GetByIDForUser(row.ID, owner.ID); !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatal("rolled back template persisted", err)
	}
	if err := repos.Template.CreateWithDB(db, row); err != nil {
		t.Fatal(err)
	}
	if err := repos.Template.IncrementUsageWithDB(db, row.ID, other.ID, time.Now()); !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatal("foreign usage update accepted", err)
	}
	if err := repos.Template.Delete(row.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := repos.Template.GetByID(row.ID); !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatal("deleted template remained active", err)
	}
}
