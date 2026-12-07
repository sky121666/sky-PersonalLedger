package repository

import (
	"context"
	"errors"
	"math"
	"strings"
	"testing"
	"time"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
)

func TestTransactionCSVProjectionKeepsHistoricalCategoryAndAccountScope(t *testing.T) {
	repo, filter, _ := newTransactionCancellationBoundaryFixture(t)
	filter.AccountID = "boundary-target"
	var rows []TransactionCSVRow
	if err := repo.VisitCSVRows(filter, false, func(row TransactionCSVRow) error {
		rows = append(rows, row)
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if len(rows) != 2 || rows[0].Amount != 12.5 || rows[1].Amount != 7.5 ||
		rows[0].CategoryName != "历史分类" || rows[0].AccountName != "本人账户" {
		t.Fatalf("CSV projection lost scope/history or inherited list pagination: %+v", rows)
	}
	if err := repo.DB().Delete(&model.Account{}, "id = ?", "boundary-owner").Error; err != nil {
		t.Fatal(err)
	}
	rows = nil
	if err := repo.VisitCSVRows(filter, true, func(row TransactionCSVRow) error {
		rows = append(rows, row)
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if len(rows) != 2 || rows[0].AccountName != "" || rows[0].CategoryName != "历史分类" {
		t.Fatalf("deleted account should be absent without losing transactions/history: %+v", rows)
	}
}

func TestTransactionCSVCursorFailuresReleaseConnection(t *testing.T) {
	for _, failure := range []string{"cancelled_before", "cancelled_during", "visitor", "scan", "filter", "query"} {
		t.Run(failure, func(t *testing.T) {
			repo, filter, pool := newTransactionCancellationBoundaryFixture(t)
			pool.SetMaxOpenConns(1)
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			visitorFailure := errors.New("CSV output failed")
			switch failure {
			case "cancelled_before":
				cancel()
			case "scan":
				if err := repo.DB().Exec("UPDATE transactions SET amount_cents = 'invalid' WHERE id = 'boundary-second'").Error; err != nil {
					t.Fatal(err)
				}
			case "filter":
				invalid := money.Amount(math.NaN())
				filter.MinAmount = &invalid
			case "query":
				if err := pool.Close(); err != nil {
					t.Fatal(err)
				}
			}
			visited := 0
			err := repo.WithContext(ctx).VisitCSVRows(filter, false, func(row TransactionCSVRow) error {
				visited++
				if failure == "cancelled_during" {
					cancel()
				}
				if failure == "visitor" {
					return visitorFailure
				}
				return nil
			})
			if err == nil {
				t.Fatal("cursor failure was ignored")
			}
			switch failure {
			case "cancelled_before", "cancelled_during":
				if !errors.Is(err, context.Canceled) || failure == "cancelled_during" && visited != 1 {
					t.Fatalf("visited=%d cancellation=%v", visited, err)
				}
			case "visitor":
				if !errors.Is(err, visitorFailure) || visited != 1 {
					t.Fatalf("visited=%d output error=%v", visited, err)
				}
			case "scan":
				if !strings.Contains(err.Error(), "Scan error") || visited != 1 {
					t.Fatalf("late scan visited=%d err=%v", visited, err)
				}
			}
			if inUse := pool.Stats().InUse; inUse != 0 {
				t.Fatalf("cursor leaked %d connections", inUse)
			}
			if failure != "query" {
				nextCtx, nextCancel := context.WithTimeout(context.Background(), 2*time.Second)
				defer nextCancel()
				var count int64
				if err := repo.DB().WithContext(nextCtx).Model(&model.Transaction{}).Count(&count).Error; err != nil || count != 3 {
					t.Fatalf("connection unusable after failure: count=%d err=%v", count, err)
				}
			}
		})
	}
}
