package service

import (
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/config"
	"github.com/sky/personal-ledger/internal/database"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
	"github.com/sky/personal-ledger/internal/repository"
	"gorm.io/gorm"
)

func TestAssetTrendKeepsBalancesAndTransactionsOnOneSnapshot(t *testing.T) {
	stats, transactions, repos, userID := newStatisticsTestService(t)
	accountID := createAccountForTest(t, repos, userID, 100)
	db := repos.Account.DB()
	var wrote atomic.Bool
	var writeErr error
	// Commit through the normal writer between the account and cash flow reads.
	const name = "test:asset-trend-write-after-account-read"
	if err := db.Callback().Query().After("gorm:query").Register(name, func(q *gorm.DB) {
		if q.Statement.Table != "accounts" || !wrote.CompareAndSwap(false, true) {
			return
		}
		_, writeErr = transactions.Create(userID, CreateTransactionRequest{
			AccountID: accountID, Type: "expense", Amount: 10,
			TransactionDate: time.Now().Format(time.RFC3339),
		})
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Callback().Query().Remove(name) })
	before, err := stats.GetAssetTrend(userID, 2)
	if err != nil || !wrote.Load() || writeErr != nil {
		t.Fatalf("trend=%v, wrote=%v, writer=%v", err, wrote.Load(), writeErr)
	}
	if before.CurrentNetWorth != 100 || before.Items[1].MonthExpense != 0 {
		t.Fatalf("trend mixed two committed states: %+v", before)
	}
	after, err := stats.GetAssetTrend(userID, 2)
	if err != nil || after.CurrentNetWorth != 90 || after.Items[1].MonthExpense != 10 {
		t.Fatalf("next read missed committed expense: %+v, %v", after, err)
	}
}

// Run the same month boundary checks on the database matrix. A month end
// rounded up to the following midnight would pick the wrong closing entry.
func TestAssetTrendMonthBoundaryIntegration(t *testing.T) {
	for _, driver := range []string{"sqlite", "postgres", "mysql"} {
		t.Run(driver, func(t *testing.T) {
			cfg := config.DatabaseConfig{Driver: driver, MaxOpenConns: 3, MaxIdleConns: 2}
			if driver == "sqlite" {
				cfg.Path = t.TempDir() + "/assets.db"
			} else {
				cfg.DSN = os.Getenv("LEDGER_TEST_" + strings.ToUpper(driver) + "_DSN")
				if cfg.DSN == "" {
					t.Skip("isolated test database not configured")
				}
			}
			db, err := database.InitWithConfig(cfg)
			if err != nil {
				t.Fatal(err)
			}
			conn, err := db.DB()
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = conn.Close() })
			repos := repository.NewRepositories(db)
			user := &model.User{Username: "assets-" + uuid.NewString(), PasswordHash: "fixture"}
			if err := repos.User.Create(user); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				for _, row := range []any{&model.AccountLog{}, &model.Account{}} {
					if err := db.Unscoped().Where("user_id = ?", user.ID).Delete(row).Error; err != nil {
						t.Error(err)
					}
				}
				if err := db.Unscoped().Delete(user).Error; err != nil {
					t.Error(err)
				}
			})
			now := time.Now()
			start := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.Local)
			id := uuid.NewString()
			if err := repos.Account.Create(&model.Account{
				ID: id, UserID: user.ID, Name: "Savings", Type: "cash",
				InitialBalance: 25, CurrentBalance: 45, CreatedAt: start.AddDate(0, -125, 0),
			}); err != nil {
				t.Fatal(err)
			}
			for _, entry := range []struct {
				at      time.Time
				balance money.Amount
			}{
				{start.AddDate(0, -2, 0), 0},
				{start.Add(-time.Millisecond), 35.25},
				{start, 45},
			} {
				log := model.AccountLog{
					ID: uuid.NewString(), AccountID: id, UserID: user.ID, Type: "adjustment",
					CreatedAt: entry.at, BalanceAfter: entry.balance,
				}
				if err := db.Create(&log).Error; err != nil {
					t.Fatal(err)
				}
			}
			stats := NewStatisticsService(repos.Transaction, repos.Category, repos.Account, repos.AccountLog)
			for _, months := range []int{12, 120} {
				result, err := stats.GetAssetTrend(user.ID, months)
				if err != nil {
					t.Fatal(err)
				}
				if len(result.Items) != months || result.Items[0].NetWorth != 25 || result.Items[months-3].NetWorth != 0 ||
					result.Items[months-2].NetWorth != 35.25 || result.Items[months-1].NetWorth != 45 {
					t.Fatalf("unexpected %d-month closing balances: %+v", months, result.Items)
				}
			}
		})
	}
}
