package service

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/repository"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

type assetTrendSQLCounter struct {
	logger.Interface
	statements int
	historical int
}

func (c *assetTrendSQLCounter) Trace(ctx context.Context, begin time.Time, fc func() (string, int64), err error) {
	query, _ := fc()
	c.statements++
	if strings.Contains(query, "account_logs") {
		c.historical++
	}
}

func TestAssetTrendBatchesHistoricalBalanceLookups(t *testing.T) {
	_, _, repos, userID := newStatisticsTestService(t)
	now := time.Now().In(time.Local)
	currentMonthStart := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.Local)

	cashID, creditID := uuid.NewString(), uuid.NewString()
	created := currentMonthStart.AddDate(0, -6, 0)
	for _, account := range []model.Account{
		{ID: cashID, UserID: userID, Name: "cash", Type: "cash", CreatedAt: created, InitialBalance: 20, CurrentBalance: 100},
		{ID: creditID, UserID: userID, Name: "credit", Type: "credit", CreatedAt: created, InitialBalance: 10, CurrentBalance: 50},
	} {
		if err := repos.Account.Create(&account); err != nil {
			t.Fatal(err)
		}
	}

	otherUser := &model.User{Username: "other-" + uuid.NewString(), PasswordHash: "hash"}
	if err := repos.User.Create(otherUser); err != nil {
		t.Fatal(err)
	}

	tieAt := currentMonthStart.AddDate(0, -3, 5)
	logs := []model.AccountLog{
		{ID: "zero-cash", AccountID: cashID, UserID: userID, Type: "adjustment", BalanceAfter: 0, CreatedAt: currentMonthStart.AddDate(0, -6, 5)},
		{ID: "old-cash", AccountID: cashID, UserID: userID, Type: "adjustment", BalanceAfter: 30, CreatedAt: currentMonthStart.AddDate(0, -5, 5)},
		{ID: "old-credit", AccountID: creditID, UserID: userID, Type: "adjustment", BalanceAfter: 15, CreatedAt: currentMonthStart.AddDate(0, -5, 5)},
		{ID: "aaa-tie", AccountID: cashID, UserID: userID, Type: "adjustment", BalanceAfter: 40, CreatedAt: tieAt},
		{ID: "zzz-tie", AccountID: cashID, UserID: userID, Type: "adjustment", BalanceAfter: 45, CreatedAt: tieAt},
		{ID: "recent-cash", AccountID: cashID, UserID: userID, Type: "adjustment", BalanceAfter: 60, CreatedAt: currentMonthStart.AddDate(0, -1, 5)},
		{ID: "recent-credit", AccountID: creditID, UserID: userID, Type: "adjustment", BalanceAfter: 25, CreatedAt: currentMonthStart.AddDate(0, -1, 5)},
		// Stamped exactly at next month's midnight: must belong to the next
		// month, never to the previous month's closing balance.
		{ID: "boundary-cash", AccountID: cashID, UserID: userID, Type: "adjustment", BalanceAfter: 999, CreatedAt: currentMonthStart},
		// Same account id, different owner: must never enter this user's logs.
		{ID: "other-user-cash", AccountID: cashID, UserID: otherUser.ID, Type: "adjustment", BalanceAfter: 777, CreatedAt: currentMonthStart.AddDate(0, -2, 5)},
	}
	if err := repos.Account.DB().CreateInBatches(&logs, 10).Error; err != nil {
		t.Fatal(err)
	}

	accounts, err := loadStatisticsAccountBalances(repos.Account.DB(), userID)
	if err != nil {
		t.Fatal(err)
	}

	for _, months := range []int{1, 12, 120} {
		counter := &assetTrendSQLCounter{Interface: logger.Default.LogMode(logger.Silent)}
		scoped := repository.NewRepositories(repos.Transaction.DB().Session(&gorm.Session{Logger: counter}))
		stats := NewStatisticsService(scoped.Transaction, scoped.Category, scoped.Account, scoped.AccountLog)
		result, err := stats.GetAssetTrend(userID, months)
		if err != nil {
			t.Fatalf("months=%d: %v", months, err)
		}
		t.Logf("months=%d statements=%d historicalQueries=%d", months, counter.statements, counter.historical)
		if len(result.Items) != months {
			t.Fatalf("months=%d items=%d", months, len(result.Items))
		}
		wantStatements := 3 // accounts, monthly sums, one batched historical query
		wantHistorical := 1
		if months == 1 {
			wantStatements = 2 // no historical months, so no historical query
			wantHistorical = 0
		}
		if counter.statements != wantStatements {
			t.Fatalf("months=%d statements=%d, want %d", months, counter.statements, wantStatements)
		}
		if counter.historical != wantHistorical {
			t.Fatalf("months=%d historicalQueries=%d, want %d", months, counter.historical, wantHistorical)
		}

		assertFloatEqual(t, "current assets", result.CurrentAssets, 100)
		assertFloatEqual(t, "current debts", result.CurrentDebts, 50)
		assertFloatEqual(t, "current net worth", result.CurrentNetWorth, 50)

		// Assert the order, carry forward holdings, and distinguish a recorded
		// zero from a missing balance. Ties use descending id, even in a gap.
		for index, item := range result.Items {
			offset := months - 1 - index
			monthStart := currentMonthStart.AddDate(0, -offset, 0)
			if item.Month != monthStart.Format("2006-01") {
				t.Fatalf("month[%d] = %s, expected %s", index, item.Month, monthStart.Format("2006-01"))
			}
			switch offset {
			case 0:
				assertFloatEqual(t, "current assets", item.TotalAssets, 100)
				assertFloatEqual(t, "current debts", item.TotalDebts, 50)
				continue
			case 1:
				assertFloatEqual(t, "exclusive boundary assets", item.TotalAssets, 60)
				assertFloatEqual(t, "exclusive boundary debts", item.TotalDebts, 25)
			case 2, 3:
				assertFloatEqual(t, "same-time winner and user isolation", item.TotalAssets, 45)
				assertFloatEqual(t, "unchanged debt", item.TotalDebts, 15)
			case 6:
				assertFloatEqual(t, "recorded zero", item.TotalAssets, 0)
				assertFloatEqual(t, "initial balance without logs", item.TotalDebts, 10)
			}
			// Check every historical point against the former single-month read.
			monthEnd := monthStart.AddDate(0, 1, 0).Add(-time.Nanosecond)
			snapshots, err := repos.AccountLog.LatestExactBalancesAt(userID, monthEnd)
			if err != nil {
				t.Fatal(err)
			}
			assets, debts, err := balancesFromAccountSnapshotsChecked(accounts, snapshots, monthEnd)
			if err != nil {
				t.Fatal(err)
			}
			if assets != item.TotalAssets || debts != item.TotalDebts {
				t.Fatalf("months=%d month=%s batched=(%v,%v) reference=(%v,%v)",
					months, item.Month, item.TotalAssets, item.TotalDebts, assets, debts)
			}
		}
	}
}
