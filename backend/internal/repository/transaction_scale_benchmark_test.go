package repository

import (
	"fmt"
	"sort"
	"testing"
	"time"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
)

type transactionScaleBenchmarkExpectation struct {
	page         []model.Transaction
	expenseCount int64
	summary      DateRangeSum
}

func BenchmarkLedgerScaleList(b *testing.B) {
	for _, count := range []int{10_000, 100_000} {
		b.Run(fmt.Sprintf("transactions_%d/month_expense_page_1_size_50", count), func(b *testing.B) {
			b.StopTimer()
			repository, userID, start, end, expected := newTransactionScaleBenchmarkFixture(b, count)
			filter := TransactionFilter{
				UserID: userID, StartDate: &start, EndDate: &end, Type: "expense", Page: 1, PageSize: 50,
			}
			foreignFilter := filter
			foreignFilter.UserID++
			foreignRows, foreignTotal, err := repository.List(foreignFilter)
			if err != nil || len(foreignRows) != 0 || foreignTotal != 0 {
				b.Fatalf("foreign list length=%d total=%d err=%v", len(foreignRows), foreignTotal, err)
			}
			checkPage := func(rows []model.Transaction, total int64, err error) {
				if err != nil || len(rows) != len(expected.page) || total != expected.expenseCount {
					b.Fatalf("list length=%d want=%d total=%d want=%d err=%v", len(rows), len(expected.page), total, expected.expenseCount, err)
				}
				for index, expectedRow := range expected.page {
					row := rows[index]
					if row.ID != expectedRow.ID || row.UserID != userID || row.Type != "expense" ||
						!row.TransactionDate.Equal(expectedRow.TransactionDate) || row.Amount != expectedRow.Amount ||
						row.Source != "manual" || row.Account == nil || row.Account.ID != row.AccountID ||
						row.Account.UserID != userID || row.Account.Name != "Wallet" {
						b.Fatalf("list row=%d got=%+v want=%+v", index, row, expectedRow)
					}
				}
			}
			checkPage(repository.List(filter))
			b.ReportAllocs()
			b.ResetTimer()
			b.StartTimer()
			for iteration := 0; iteration < b.N; iteration++ {
				checkPage(repository.List(filter))
			}
			b.StopTimer()
			b.ReportMetric(float64(count), "fixture_rows")
			b.ReportMetric(float64(expected.expenseCount), "matching_rows")
		})
	}
}

func BenchmarkLedgerScaleMonthlySummary(b *testing.B) {
	for _, count := range []int{10_000, 100_000} {
		b.Run(fmt.Sprintf("transactions_%d/month_2026_06", count), func(b *testing.B) {
			b.StopTimer()
			repository, userID, start, end, expected := newTransactionScaleBenchmarkFixture(b, count)
			foreignSummary, err := repository.SumByDateRange(userID+1, start, end)
			if err != nil || foreignSummary == nil || *foreignSummary != (DateRangeSum{}) {
				b.Fatalf("foreign summary=%+v err=%v", foreignSummary, err)
			}
			checkSummary := func(summary *DateRangeSum, err error) {
				if err != nil || summary == nil || *summary != expected.summary {
					b.Fatalf("summary=%+v want=%+v err=%v", summary, expected.summary, err)
				}
			}
			checkSummary(repository.SumByDateRange(userID, start, end))
			b.ReportAllocs()
			b.ResetTimer()
			b.StartTimer()
			for iteration := 0; iteration < b.N; iteration++ {
				checkSummary(repository.SumByDateRange(userID, start, end))
			}
			b.StopTimer()
			b.ReportMetric(float64(count), "fixture_rows")
			b.ReportMetric(float64(expected.summary.Count), "matching_rows")
		})
	}
}

func newTransactionScaleBenchmarkFixture(b *testing.B, count int) (*TransactionRepository, uint, time.Time, time.Time, transactionScaleBenchmarkExpectation) {
	b.Helper()
	repository, userID, yearStart, _ := newTransactionBenchmarkFixture(b, count)
	sqlDB, err := repository.DB().DB()
	if err != nil {
		b.Fatalf("get benchmark database connection: %v", err)
	}
	b.Cleanup(func() {
		if err := sqlDB.Close(); err != nil {
			b.Errorf("close benchmark database: %v", err)
		}
	})
	var actualCount int64
	if err := repository.DB().Unscoped().Model(&model.Transaction{}).Count(&actualCount).Error; err != nil || actualCount != int64(count) {
		b.Fatalf("fixture rows=%d want=%d err=%v", actualCount, count, err)
	}
	if err := repository.DB().Model(&model.Transaction{}).
		Where("user_id = ?", userID).UpdateColumn("created_at", yearStart).Error; err != nil {
		b.Fatalf("set deterministic benchmark creation timestamps: %v", err)
	}
	start := yearStart.AddDate(0, 5, 0)
	end := start.AddDate(0, 1, 0).Add(-time.Nanosecond)
	var summary DateRangeSum
	var expenses []model.Transaction
	for sequence := 0; sequence < count; sequence++ {
		date := yearStart.Add(time.Duration(sequence%365) * 24 * time.Hour)
		if date.Before(start) || date.After(end) {
			continue
		}
		amount := 100 + money.Amount(sequence%1000)
		summary.Count++
		if sequence%5 == 0 {
			summary.Income += amount
		} else {
			summary.Expense += amount
			expenses = append(expenses, model.Transaction{
				ID: fmt.Sprintf("benchmark-%06d", sequence), UserID: userID, Type: "expense",
				TransactionDate: date, CreatedAt: yearStart, Amount: amount, Source: "manual",
			})
		}
	}
	sort.Slice(expenses, func(left, right int) bool {
		if !expenses[left].TransactionDate.Equal(expenses[right].TransactionDate) {
			return expenses[left].TransactionDate.After(expenses[right].TransactionDate)
		}
		return expenses[left].ID > expenses[right].ID
	})
	expectedPage := append([]model.Transaction(nil), expenses[:min(50, len(expenses))]...)
	return repository, userID, start, end, transactionScaleBenchmarkExpectation{
		page: expectedPage, expenseCount: int64(len(expenses)), summary: summary,
	}
}
