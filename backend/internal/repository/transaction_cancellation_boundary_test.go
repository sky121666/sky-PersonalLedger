package repository

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/sky/personal-ledger/internal/model"
	"gorm.io/gorm"
)

func newTransactionCancellationBoundaryFixture(t *testing.T) (*TransactionRepository, TransactionFilter, *sql.DB) {
	t.Helper()
	repos, owner, other := newRepositoryTestFixture(t)
	db := repos.Transaction.DB()
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := sqlDB.Close(); err != nil {
			t.Error(err)
		}
	})
	accounts := []model.Account{
		{ID: "boundary-owner", UserID: owner.ID, Name: "本人账户", Type: "cash"},
		{ID: "boundary-target", UserID: owner.ID, Name: "本人转入账户", Type: "bank"},
		{ID: "boundary-foreign", UserID: other.ID, Name: "他人账户", Type: "cash"},
	}
	if err := db.Create(&accounts).Error; err != nil {
		t.Fatal(err)
	}
	category := model.Category{ID: "boundary-category", UserID: owner.ID, Name: "历史分类", Type: "expense"}
	if err := db.Create(&category).Error; err != nil {
		t.Fatal(err)
	}
	at := time.Date(2026, 11, 6, 12, 0, 0, 0, time.Local)
	transactions := []model.Transaction{
		{ID: "boundary-first", UserID: owner.ID, AccountID: accounts[0].ID, ToAccountID: &accounts[1].ID, CategoryID: &category.ID, Type: "expense", Amount: 12.5, Tags: `["旅行"]`, TransactionDate: at},
		{ID: "boundary-second", UserID: owner.ID, AccountID: accounts[0].ID, ToAccountID: &accounts[1].ID, CategoryID: &category.ID, Type: "expense", Amount: 7.5, Tags: `["旅行"]`, TransactionDate: at.AddDate(0, 0, -1)},
		{ID: "boundary-other", UserID: other.ID, AccountID: accounts[2].ID, Type: "expense", Amount: 999, Tags: `["旅行"]`, TransactionDate: at},
	}
	if err := db.Create(&transactions).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Delete(&category).Error; err != nil {
		t.Fatal(err)
	}
	return repos.Transaction, TransactionFilter{UserID: owner.ID, Type: "expense", Page: 1, PageSize: 1}, sqlDB
}

func TestTransactionCancellationBoundaryPreloadFailureReturnsNoPartialResults(t *testing.T) {
	for _, failure := range []string{"canceled", "database_closed"} {
		t.Run(failure, func(t *testing.T) {
			repo, filter, sqlDB := newTransactionCancellationBoundaryFixture(t)
			before, total, err := repo.List(filter)
			if err != nil || total != 2 || len(before) != 1 || before[0].ID != "boundary-first" ||
				before[0].Account == nil || before[0].ToAccount == nil || before[0].Category == nil || before[0].Category.UserID != filter.UserID {
				t.Fatalf("healthy pagination, user scope or historical preload changed: list = %+v, total = %d, err = %v", before, total, err)
			}
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			pageRead, preloadStarted := false, false
			if err := repo.DB().Callback().Query().After("gorm:query").Before("gorm:preload").Register("transaction-cancellation-page-read", func(query *gorm.DB) {
				if query.Statement.Context != ctx {
					return
				}
				if transactions, ok := query.Statement.Dest.(*[]model.Transaction); ok && query.Error == nil && len(*transactions) == 1 && query.RowsAffected == 1 {
					pageRead = true
				}
			}); err != nil {
				t.Fatal(err)
			}
			if err := repo.DB().Callback().Query().Before("gorm:query").Register("transaction-cancellation-preload-failure", func(query *gorm.DB) {
				if query.Statement.Context != ctx || query.Statement.Table != "accounts" || preloadStarted {
					return
				}
				preloadStarted = true
				if failure == "canceled" {
					cancel()
				} else if err := sqlDB.Close(); err != nil {
					t.Error(err)
				}
			}); err != nil {
				t.Fatal(err)
			}
			scopedRepo := NewTransactionRepository(repo.DB().WithContext(ctx))
			list, total, err := scopedRepo.List(filter)
			if !pageRead || !preloadStarted {
				t.Fatalf("failure did not follow a real loaded page: pageRead = %t, preloadStarted = %t", pageRead, preloadStarted)
			}
			if err == nil || failure == "canceled" && !errors.Is(err, context.Canceled) ||
				failure == "database_closed" && (ctx.Err() != nil || !strings.Contains(err.Error(), "database is closed")) {
				t.Fatalf("real preload failure was lost or replaced: %v", err)
			}
			if list != nil || total != 0 {
				t.Fatalf("preload failure exposed partial data: len(list) = %d, total = %d, err = %v; want nil, 0, original error", len(list), total, err)
			}
		})
	}
}

type transactionCancellationSQLitePseudoMySQLDialect struct{ gorm.Dialector }

func (transactionCancellationSQLitePseudoMySQLDialect) Name() string { return "mysql" }

func TestTransactionCancellationBoundarySQLitePseudoMySQLProbeErrors(t *testing.T) {
	for _, failure := range []string{"canceled", "deadline", "canceled_after_probe_error", "capability_unavailable"} {
		t.Run(failure, func(t *testing.T) {
			repo, filter, _ := newTransactionCancellationBoundaryFixture(t)
			if repo.DB().Dialector.Name() != "sqlite" {
				t.Fatal("this branch regression requires real SQLite with a pseudo MySQL dialect")
			}
			db := repo.DB().Session(&gorm.Session{NewDB: true})
			db.Config.Dialector = transactionCancellationSQLitePseudoMySQLDialect{db.Config.Dialector}
			ctx := context.Background()
			expected := ErrTransactionTagFilterUnavailable
			var cancelAfterProbe context.CancelFunc
			if failure == "canceled" {
				canceled, cancel := context.WithCancel(ctx)
				cancel()
				ctx, expected = canceled, context.Canceled
			} else if failure == "deadline" {
				expired, cancel := context.WithDeadline(ctx, time.Now().Add(-time.Second))
				defer cancel()
				ctx, expected = expired, context.DeadlineExceeded
			} else if failure == "canceled_after_probe_error" {
				canceled, cancel := context.WithCancel(ctx)
				defer cancel()
				ctx, expected = canceled, context.Canceled
				cancelAfterProbe = cancel
			}
			var probeErrors []error
			if err := db.Callback().Row().After("gorm:row").Register("transaction-cancellation-mysql-probe", func(query *gorm.DB) {
				if strings.Contains(query.Statement.SQL.String(), "JSON_TABLE") {
					if query.Statement.Context != ctx {
						t.Error("capability SQL lost the repository context")
					}
					probeErrors = append(probeErrors, query.Error)
					if cancelAfterProbe != nil {
						cancelAfterProbe()
					}
				}
			}); err != nil {
				t.Fatal(err)
			}
			scopedRepo := NewTransactionRepository(db.WithContext(ctx))
			filter.TagName = "旅行"
			list, total, err := scopedRepo.List(filter)
			if !errors.Is(err, expected) || list != nil || total != 0 {
				t.Errorf("list probe: list = %+v, total = %d, err = %v, want %v with no data", list, total, err, expected)
			}
			summary, err := scopedRepo.FilterSummary(filter)
			if !errors.Is(err, expected) || summary != nil {
				t.Errorf("summary probe: summary = %+v, err = %v, want %v with no data", summary, err, expected)
			}
			if len(probeErrors) != 2 {
				t.Fatalf("expected both capability queries to reach SQLite, got %d", len(probeErrors))
			}
			for probeIndex, probeError := range probeErrors {
				if failure == "canceled_after_probe_error" && probeIndex == 0 {
					if probeError == nil || errors.Is(probeError, context.Canceled) {
						t.Errorf("expected a real SQLite capability error before cancellation, got %v", probeError)
					}
				} else if failure != "capability_unavailable" && !errors.Is(probeError, expected) {
					t.Errorf("underlying capability SQL returned %v, want %v", probeError, expected)
				} else if failure == "capability_unavailable" && probeError == nil {
					t.Error("SQLite unexpectedly accepted the MySQL capability SQL")
				}
			}
		})
	}
}
