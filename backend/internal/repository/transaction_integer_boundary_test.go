package repository

import (
	"context"
	"math"
	"reflect"
	"testing"
	"time"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
)

func TestTransactionIntegerBoundaryRejectsLossAndPartialResults(t *testing.T) {
	for _, scenario := range []struct {
		name   string
		values []any
	}{
		{"inexact-cent", []any{int64(3518437208883213)}},
		{"negative-inexact-cent", []any{int64(-3518437208883213)}},
		{"outside-range", []any{money.MaxMinorUnits + 1}},
		{"fractional-cent", []any{1.5}},
		{"sql-int64-overflow", []any{int64(math.MaxInt64), int64(1)}},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			repos, owner, _ := newRepositoryTestFixture(t)
			start := time.Date(2026, 1, 1, 0, 0, 0, 0, time.Local)
			seedTransactionIntegerBoundary(t, repos, owner.ID, "a-valid", 0, start)
			for index, value := range scenario.values {
				id := "z-invalid"
				if index > 0 {
					id += "-tail"
				}
				seedTransactionIntegerBoundary(t, repos, owner.ID, id, value, start.AddDate(0, 0, 1))
			}
			for _, query := range transactionIntegerBoundaryQueries(repos.Transaction, owner.ID, start, start.AddDate(1, 0, 0)) {
				t.Run(query.name, func(t *testing.T) {
					result, err := query.run()
					if scenario.name == "negative-inexact-cent" && query.name == "maximum" {
						if err != nil || result.(MaxExpenseSummary).Amount != 0 {
							t.Fatalf("maximum should select the valid zero expense: %#v, %v", result, err)
						}
						return
					}
					if err == nil {
						t.Fatalf("invalid aggregate returned success: %#v", result)
					}
					if !reflect.ValueOf(result).IsZero() {
						t.Fatalf("aggregate returned partial result on error: %#v, %v", result, err)
					}
				})
			}
		})
	}
}

func TestTransactionIntegerBoundaryEmptyAndDatabaseErrors(t *testing.T) {
	repos, owner, _ := newRepositoryTestFixture(t)
	start := time.Date(2026, 1, 1, 0, 0, 0, 0, time.Local)
	end := start.AddDate(1, 0, 0)
	empty, err := repos.Transaction.SumByDateRange(owner.ID, start, end)
	if err != nil || empty == nil || *empty != (DateRangeSum{}) {
		t.Fatalf("empty aggregate = %#v, %v", empty, err)
	}
	maximum, err := repos.Transaction.MaxExpenseForReport(owner.ID, start, end)
	if err != nil || maximum != (MaxExpenseSummary{}) {
		t.Fatalf("empty maximum = %#v, %v", maximum, err)
	}
	for _, query := range transactionIntegerBoundaryQueries(repos.Transaction, owner.ID, start, end) {
		t.Run("empty/"+query.name, func(t *testing.T) {
			if _, err := query.run(); err != nil {
				t.Fatalf("empty query: %v", err)
			}
		})
	}
	cancelled, cancel := context.WithCancel(context.Background())
	cancel()
	for _, query := range transactionIntegerBoundaryQueries(NewTransactionRepository(repos.Transaction.DB().WithContext(cancelled)), owner.ID, start, end) {
		t.Run("cancelled/"+query.name, func(t *testing.T) {
			result, err := query.run()
			if err == nil || !reflect.ValueOf(result).IsZero() {
				t.Fatalf("cancelled aggregate = %#v, %v", result, err)
			}
		})
	}
	sqlDB, err := repos.Transaction.DB().DB()
	if err != nil {
		t.Fatal(err)
	}
	if err := sqlDB.Close(); err != nil {
		t.Fatal(err)
	}
	for _, query := range transactionIntegerBoundaryQueries(repos.Transaction, owner.ID, start, end) {
		t.Run("closed/"+query.name, func(t *testing.T) {
			result, err := query.run()
			if err == nil || !reflect.ValueOf(result).IsZero() {
				t.Fatalf("closed database aggregate = %#v, %v", result, err)
			}
		})
	}
}

func TestTransactionIntegerBoundaryExactCentsRemainExact(t *testing.T) {
	repos, owner, other := newRepositoryTestFixture(t)
	start := time.Date(2026, 1, 1, 0, 0, 0, 0, time.Local)
	seedTransactionIntegerBoundary(t, repos, owner.ID, "exact", int64(3518437208883214), start)
	seedTransactionIntegerBoundary(t, repos, other.ID, "other", money.MaxMinorUnits+1, start)
	seedTransactionIntegerBoundary(t, repos, owner.ID, "deleted", money.MaxMinorUnits+1, start)
	if err := repos.Transaction.Delete("deleted"); err != nil {
		t.Fatal(err)
	}
	for _, query := range transactionIntegerBoundaryQueries(repos.Transaction, owner.ID, start, start.AddDate(1, 0, 0)) {
		t.Run(query.name, func(t *testing.T) {
			result, err := query.run()
			if err != nil {
				t.Fatalf("exact aggregate = %#v, %v", result, err)
			}
		})
	}
	sum, err := repos.Transaction.SumByDateRange(owner.ID, start, start.AddDate(1, 0, 0))
	if err != nil || sum.Expense.Cents() != 3518437208883214 || sum.Count != 1 {
		t.Fatalf("exact stored cents changed: %#v, %v", sum, err)
	}
}

type transactionIntegerBoundaryQuery struct {
	name string
	run  func() (any, error)
}

func transactionIntegerBoundaryQueries(repo *TransactionRepository, userID uint, start, end time.Time) []transactionIntegerBoundaryQuery {
	return []transactionIntegerBoundaryQuery{
		{"category", func() (any, error) { return repo.SumByCategory(userID, start, end, "expense") }},
		{"report", func() (any, error) { return repo.SumByCategoryForReport(userID, start, end, "expense") }},
		{"maximum", func() (any, error) { return repo.MaxExpenseForReport(userID, start, end) }},
		{"member", func() (any, error) { return repo.SumExpenseByMember(userID, start, end) }},
		{"member-category", func() (any, error) { return repo.SumExpenseByMemberAndCategory(userID, start, end) }},
		{"balance-delta", func() (any, error) { return repo.SumBalanceDeltaByAccount(userID, start, end) }},
		{"range", func() (any, error) { return repo.SumByDateRange(userID, start, end) }},
		{"day", func() (any, error) { return repo.SumByDay(userID, start, end) }},
		{"month", func() (any, error) { return repo.SumByMonth(userID, start, end) }},
		{"year", func() (any, error) { return repo.SumByYear(userID, start, end) }},
	}
}

func seedTransactionIntegerBoundary(t *testing.T, repos *Repositories, userID uint, id string, cents any, at time.Time) {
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
