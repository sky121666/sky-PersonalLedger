package service

import (
	"context"
	"errors"
	"path/filepath"
	"testing"
	"time"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/repository"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func TestStatisticsDirectCallsPreserveBoundDatabaseContexts(t *testing.T) {
	for _, test := range []struct {
		name       string
		repository string
		read       func(*StatisticsService, uint) (bool, error)
	}{
		{name: "overview", repository: "transaction", read: func(stats *StatisticsService, userID uint) (bool, error) {
			result, err := stats.GetOverview(userID, "2026-05")
			return result == nil, err
		}},
		{name: "categories", repository: "category", read: func(stats *StatisticsService, userID uint) (bool, error) {
			result, err := stats.GetCategoryStats(userID, "2026-05", "expense")
			return result == nil, err
		}},
		{name: "trend", repository: "transaction", read: func(stats *StatisticsService, userID uint) (bool, error) {
			result, err := stats.GetTrend(userID, "2026-05")
			return result == nil, err
		}},
		{name: "asset-accounts", repository: "account", read: func(stats *StatisticsService, userID uint) (bool, error) {
			result, err := stats.GetAssetTrend(userID, 2)
			return result == nil, err
		}},
		{name: "asset-transactions", repository: "transaction", read: func(stats *StatisticsService, userID uint) (bool, error) {
			result, err := stats.GetAssetTrend(userID, 2)
			return result == nil, err
		}},
		{name: "asset-snapshots", repository: "account-log", read: func(stats *StatisticsService, userID uint) (bool, error) {
			result, err := stats.GetAssetTrend(userID, 2)
			return result == nil, err
		}},
	} {
		t.Run(test.name, func(t *testing.T) {
			original, _, repos, userID := newStatisticsTestService(t)
			sqlDB, err := repos.Transaction.DB().DB()
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				if err := sqlDB.Close(); err != nil {
					t.Error(err)
				}
			})
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			bound := *original
			switch test.repository {
			case "transaction":
				bound.txRepo = repository.NewTransactionRepository(repos.Transaction.DB().WithContext(ctx))
			case "category":
				bound.categoryRepo = repository.NewCategoryRepository(repos.Category.DB().WithContext(ctx))
			case "account":
				bound.accountRepo = repository.NewAccountRepository(repos.Account.DB().WithContext(ctx))
			case "account-log":
				bound.accountLogs = repository.NewAccountLogRepository(repos.Transaction.DB().WithContext(ctx))
			}
			if empty, err := test.read(&bound, userID); err != nil || empty {
				t.Fatalf("healthy bound direct read: empty = %t, err = %v", empty, err)
			}
			cancel()
			if empty, err := test.read(&bound, userID); !errors.Is(err, context.Canceled) || !empty {
				t.Fatalf("bound cancellation was lost: empty = %t, err = %v", empty, err)
			}
			scoped := bound.WithContext(context.Background())
			if empty, err := test.read(scoped, userID); err != nil || empty {
				t.Fatalf("explicit request context was not applied: empty = %t, err = %v", empty, err)
			}
			if empty, err := test.read(&bound, userID); !errors.Is(err, context.Canceled) || !empty {
				t.Fatalf("request clone changed bound repository context: empty = %t, err = %v", empty, err)
			}
			if empty, err := test.read(original, userID); err != nil || empty {
				t.Fatalf("request clone changed the original service: empty = %t, err = %v", empty, err)
			}
		})
	}
}

func newStatisticsRepositoryContextDatabase(t *testing.T, schema any) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "statistics.db")), &gorm.Config{
		Logger: logger.Default.LogMode(logger.Silent),
	})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := sqlDB.Close(); err != nil {
			t.Error(err)
		}
	})
	if err := db.AutoMigrate(schema); err != nil {
		t.Fatal(err)
	}
	return db
}

func TestStatisticsContextClonesRetainIndependentRepositoryDatabases(t *testing.T) {
	txDB := newStatisticsRepositoryContextDatabase(t, &model.Transaction{})
	categoryDB := newStatisticsRepositoryContextDatabase(t, &model.Category{})
	accountDB := newStatisticsRepositoryContextDatabase(t, &model.Account{})
	logDB := newStatisticsRepositoryContextDatabase(t, &model.AccountLog{})
	now := time.Now()
	currentMonth := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.Local)
	month := currentMonth.Format("2006-01")
	categoryID := "independent-category"
	transactions := []model.Transaction{
		{ID: "independent-income", UserID: 101, AccountID: "independent-account", Type: "income", Amount: 100, TransactionDate: currentMonth.Add(12 * time.Hour)},
		{ID: "independent-expense", UserID: 101, AccountID: "independent-account", CategoryID: &categoryID, Type: "expense", Amount: 25, TransactionDate: currentMonth.Add(12 * time.Hour)},
	}
	if err := txDB.Create(&transactions).Error; err != nil {
		t.Fatal(err)
	}
	if err := categoryDB.Create(&model.Category{ID: categoryID, UserID: 101, Name: "独立分类库", Type: "expense"}).Error; err != nil {
		t.Fatal(err)
	}
	if err := accountDB.Create(&model.Account{
		ID: "independent-account", UserID: 101, Name: "独立账户库", Type: "cash",
		InitialBalance: 50, CurrentBalance: 75, CreatedAt: currentMonth.AddDate(0, -2, 0),
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := logDB.Create(&model.AccountLog{
		ID: "independent-log", UserID: 101, AccountID: "independent-account", Type: "adjustment",
		BalanceBefore: 50, BalanceAfter: 40, CreatedAt: currentMonth.AddDate(0, -1, 0).Add(12 * time.Hour),
	}).Error; err != nil {
		t.Fatal(err)
	}
	original := NewStatisticsService(
		repository.NewTransactionRepository(txDB), repository.NewCategoryRepository(categoryDB),
		repository.NewAccountRepository(accountDB), repository.NewAccountLogRepository(logDB),
	)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	scoped := original.WithContext(ctx)
	categories, err := scoped.GetCategoryStats(101, month, "expense")
	if err != nil || categories == nil || categories.Total != 25 || len(categories.Items) != 1 || categories.Items[0].CategoryName != "独立分类库" {
		t.Fatalf("request clone lost its category database: %+v, %v", categories, err)
	}
	assets, err := scoped.GetAssetTrend(101, 2)
	if err != nil || assets == nil || assets.CurrentNetWorth != 75 || len(assets.Items) != 2 ||
		assets.Items[0].NetWorth != 40 || assets.Items[1].MonthIncome != 100 || assets.Items[1].MonthExpense != 25 {
		t.Fatalf("request clone lost an account, log or transaction database: %+v, %v", assets, err)
	}
	cancel()
	if response, err := scoped.GetAssetTrend(101, 2); !errors.Is(err, context.Canceled) || response != nil {
		t.Fatalf("request clone ignored cancellation: %+v, %v", response, err)
	}
	assets, err = original.GetAssetTrend(101, 2)
	if err != nil || assets == nil || assets.CurrentNetWorth != 75 || len(assets.Items) != 2 || assets.Items[0].NetWorth != 40 {
		t.Fatalf("request clone modified original databases: %+v, %v", assets, err)
	}
}
