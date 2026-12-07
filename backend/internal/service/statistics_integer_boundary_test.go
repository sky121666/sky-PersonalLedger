package service

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
	"github.com/sky/personal-ledger/internal/repository"
)

func TestStatisticsIntegerBoundaryRejectsCrossBucketOverflow(t *testing.T) {
	for _, scenario := range []struct {
		name   string
		values []int64
	}{
		{"outside-range", []int64{5000000000000000, 5000000000000000}},
		{"inexact-total", []int64{3518437208883212, 1}},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			stats, _, repos, userID := newStatisticsTestService(t)
			at := time.Date(2026, 5, 1, 0, 0, 0, 0, time.Local)
			for index, cents := range scenario.values {
				seedStatisticsIntegerBoundary(t, repos, userID, fmt.Sprintf("bucket-%d", index), cents, at.AddDate(0, 0, index))
			}
			trend, err := stats.GetTrend(userID, "2026-05")
			if err == nil || trend != nil {
				t.Errorf("trend overflow = %#v, %v", trend, err)
			}
			categories, err := stats.GetCategoryStats(userID, "2026-05", "expense")
			if err == nil || categories != nil {
				t.Errorf("category overflow = %#v, %v", categories, err)
			}
			family := NewFamilyMemberService(repos.FamilyMember, repos.Transaction).WithCategoryRepository(repos.Category)
			summary, err := family.Summary(userID, "2026-05")
			if err == nil || summary != nil {
				t.Errorf("family summary overflow = %#v, %v", summary, err)
			}
			detail, err := family.Statistics(userID, "2026-05")
			if err == nil || detail != nil {
				t.Errorf("family statistics overflow = %#v, %v", detail, err)
			}
		})
	}
}

func TestStatisticsIntegerBoundaryAverageRoundsInCents(t *testing.T) {
	stats, _, repos, userID := newStatisticsTestService(t)
	at := time.Date(2026, 4, 1, 0, 0, 0, 0, time.Local)
	seedStatisticsIntegerBoundary(t, repos, userID, "average", money.MaxMinorUnits, at)
	response, err := stats.GetOverview(userID, "2026-04")
	if err != nil || response == nil || response.DailyAverage.Cents() != 300239975158033 {
		t.Fatalf("average = %#v, %v", response, err)
	}
}

func TestStatisticsIntegerBoundaryAssetSubtotals(t *testing.T) {
	for _, historical := range []bool{false, true} {
		t.Run(fmt.Sprintf("historical-%v", historical), func(t *testing.T) {
			stats, _, repos, userID := newStatisticsTestService(t)
			now := time.Now()
			currentStart := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.Local)
			for index := 0; index < 2; index++ {
				id := fmt.Sprintf("asset-%d", index)
				if err := repos.Account.Create(&model.Account{
					ID: id, UserID: userID, Name: id, Type: "cash", CreatedAt: currentStart.AddDate(0, -2, 0),
				}); err != nil {
					t.Fatal(err)
				}
				column := "current_balance_cents"
				if historical {
					column = "initial_balance_cents"
				}
				if err := repos.Account.DB().Exec("UPDATE accounts SET "+column+" = ? WHERE id = ?", int64(5000000000000000), id).Error; err != nil {
					t.Fatal(err)
				}
			}
			months := 1
			if historical {
				months = 2
			}
			response, err := stats.GetAssetTrend(userID, months)
			if err == nil || response != nil {
				t.Fatalf("asset subtotal overflow = %#v, %v", response, err)
			}
		})
	}
}

func TestStatisticsIntegerBoundaryRejectsStoredAssetLoss(t *testing.T) {
	for _, field := range []string{"current_balance_cents", "initial_balance_cents", "balance_after_cents"} {
		t.Run(field, func(t *testing.T) {
			stats, _, repos, userID := newStatisticsTestService(t)
			now := time.Now()
			currentStart := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.Local)
			accountID := "inexact-history"
			if err := repos.Account.Create(&model.Account{
				ID: accountID, UserID: userID, Name: accountID, Type: "cash", CreatedAt: currentStart.AddDate(0, -2, 0),
			}); err != nil {
				t.Fatal(err)
			}
			if field == "balance_after_cents" {
				log := &model.AccountLog{ID: "historical-balance", UserID: userID, AccountID: accountID, Type: "adjustment", CreatedAt: currentStart.AddDate(0, -1, 0)}
				if err := repos.Account.DB().Create(log).Error; err != nil {
					t.Fatal(err)
				}
				if err := repos.Account.DB().Exec("UPDATE account_logs SET balance_after_cents = ? WHERE id = ?", int64(3518437208883213), log.ID).Error; err != nil {
					t.Fatal(err)
				}
			} else if err := repos.Account.DB().Exec("UPDATE accounts SET "+field+" = ? WHERE id = ?", int64(3518437208883213), accountID).Error; err != nil {
				t.Fatal(err)
			}
			response, err := stats.GetAssetTrend(userID, 2)
			if err == nil || response != nil {
				t.Fatalf("stored asset loss = %#v, %v", response, err)
			}
		})
	}
}

func TestStatisticsIntegerBoundaryRejectsBalanceAndChangeLoss(t *testing.T) {
	for _, scenario := range []struct {
		name     string
		previous int64
		income   int64
		expense  int64
	}{
		{"balance-overflow", 0, 5000000000000000, -5000000000000000},
		{"balance-inexact", 0, 3518437208883212, -1},
		{"change-overflow", 5000000000000000, 0, -5000000000000000},
		{"change-inexact", 3518437208883212, 0, -1},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			stats, _, repos, userID := newStatisticsTestService(t)
			at := time.Date(2026, 4, 1, 0, 0, 0, 0, time.Local)
			seedStatisticsIntegerBoundary(t, repos, userID, "expense", scenario.expense, at)
			if scenario.previous != 0 {
				seedStatisticsIntegerBoundary(t, repos, userID, "previous", scenario.previous, at.AddDate(0, -1, 0))
			}
			if scenario.income != 0 {
				seedStatisticsIntegerBoundary(t, repos, userID, "income", scenario.income, at)
				if err := repos.Transaction.DB().Exec("UPDATE transactions SET type = 'income' WHERE id = 'income'").Error; err != nil {
					t.Fatal(err)
				}
			}
			response, err := stats.GetOverview(userID, "2026-04")
			if err == nil || response != nil {
				t.Fatalf("invalid overview = %#v, %v", response, err)
			}
			if scenario.income != 0 {
				response, err := stats.GetTrend(userID, "2026-04")
				if err == nil || response != nil {
					t.Fatalf("invalid bucket balance = %#v, %v", response, err)
				}
			}
		})
	}
}

func TestStatisticsIntegerBoundaryDatabaseErrorsDiscardResponses(t *testing.T) {
	for _, closed := range []bool{false, true} {
		t.Run(fmt.Sprintf("closed-%v", closed), func(t *testing.T) {
			_, _, repos, userID := newStatisticsTestService(t)
			db := repos.Transaction.DB()
			if closed {
				sqlDB, err := db.DB()
				if err != nil {
					t.Fatal(err)
				}
				if err := sqlDB.Close(); err != nil {
					t.Fatal(err)
				}
			} else {
				cancelled, cancel := context.WithCancel(context.Background())
				cancel()
				db = db.WithContext(cancelled)
			}
			failedRepos := repository.NewRepositories(db)
			stats := NewStatisticsService(failedRepos.Transaction, failedRepos.Category, failedRepos.Account, failedRepos.AccountLog)
			family := NewFamilyMemberService(failedRepos.FamilyMember, failedRepos.Transaction).WithCategoryRepository(failedRepos.Category)
			if response, err := stats.GetOverview(userID, "2026-04"); err == nil || response != nil {
				t.Errorf("overview = %#v, %v", response, err)
			}
			if response, err := stats.GetTrend(userID, "2026-04"); err == nil || response != nil {
				t.Errorf("trend = %#v, %v", response, err)
			}
			if response, err := stats.GetCategoryStats(userID, "2026-04", "expense"); err == nil || response != nil {
				t.Errorf("categories = %#v, %v", response, err)
			}
			if response, err := stats.GetAssetTrend(userID, 2); err == nil || response != nil {
				t.Errorf("assets = %#v, %v", response, err)
			}
			if response, err := family.Summary(userID, "2026-04"); err == nil || response != nil {
				t.Errorf("family summary = %#v, %v", response, err)
			}
			if response, err := family.Statistics(userID, "2026-04"); err == nil || response != nil {
				t.Errorf("family statistics = %#v, %v", response, err)
			}
		})
	}
}

func TestStatisticsIntegerBoundaryHistoricalLogErrors(t *testing.T) {
	stats, _, repos, userID := newStatisticsTestService(t)
	cancelled, cancel := context.WithCancel(context.Background())
	cancel()
	stats.accountLogs = repository.NewAccountLogRepository(repos.Transaction.DB().WithContext(cancelled))
	response, err := stats.GetAssetTrend(userID, 2)
	if err == nil || response != nil {
		t.Fatalf("historical log cancellation = %#v, %v", response, err)
	}
}

func seedStatisticsIntegerBoundary(t *testing.T, repos *repository.Repositories, userID uint, id string, cents int64, at time.Time) {
	t.Helper()
	category, member, account := "category-"+id, "member-"+id, "account-"+id
	for _, row := range []any{
		&model.Account{ID: account, UserID: userID, Name: account, Type: "cash"},
		&model.Category{ID: category, UserID: userID, Name: category, Type: "expense"},
		&model.FamilyMember{ID: member, UserID: userID, Name: member},
		&model.Transaction{ID: id, UserID: userID, AccountID: account, CategoryID: &category, MemberID: &member, Type: "expense", TransactionDate: at, Source: "manual"},
	} {
		if err := repos.Transaction.DB().Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := repos.Transaction.DB().Exec("UPDATE transactions SET amount_cents = ? WHERE id = ?", cents, id).Error; err != nil {
		t.Fatal(err)
	}
}
