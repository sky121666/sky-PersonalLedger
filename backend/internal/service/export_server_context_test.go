package service

import (
	"bytes"
	"context"
	"encoding/csv"
	"errors"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/config"
	"github.com/sky/personal-ledger/internal/database"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/repository"
	"gorm.io/gorm"
)

func TestExportServerContextAndPages(t *testing.T) {
	for _, driver := range []string{"postgres", "mysql"} {
		t.Run(driver, func(t *testing.T) {
			dsn := strings.TrimSpace(os.Getenv("LEDGER_TEST_" + strings.ToUpper(driver) + "_DSN"))
			if dsn == "" {
				t.Skip("dedicated test database DSN not supplied")
			}
			db, err := database.InitWithConfig(config.DatabaseConfig{Driver: driver, DSN: dsn, MaxOpenConns: 4, MaxIdleConns: 2})
			if err != nil {
				t.Fatal(err)
			}
			sqlDB, err := db.DB()
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = sqlDB.Close() })
			repos, userID, accountID := newAggregateServerFixture(t, db)
			_, otherUserID, otherAccountID := newAggregateServerFixture(t, db)
			for index, row := range []struct {
				owner   uint
				account string
				remark  string
				source  string
			}{
				{userID, accountID, "first", "manual"},
				{userID, accountID, "second", "manual"},
				{userID, accountID, "third", "manual"},
				{userID, accountID, "system", "system"},
				{otherUserID, otherAccountID, "foreign", "manual"},
			} {
				if err := db.Create(&model.Transaction{
					ID:              uuid.NewString(),
					UserID:          row.owner,
					AccountID:       row.account,
					Type:            "expense",
					Amount:          12.34,
					Remark:          row.remark + ":" + strings.Repeat("x", 6000),
					Source:          row.source,
					TransactionDate: time.Date(2026, 6, index+1, 12, 0, 0, 0, time.UTC),
				}).Error; err != nil {
					t.Fatal(err)
				}
			}
			exporter := NewExportService(repos.Transaction, repos.Category, repos.Account)
			var output bytes.Buffer
			if err := exporter.WriteTransactionsCSV(context.Background(), userID, ExportFilter{}, &output); err != nil {
				t.Fatal(err)
			}
			if !bytes.HasPrefix(output.Bytes(), []byte{0xEF, 0xBB, 0xBF}) {
				t.Fatal("CSV missing UTF-8 BOM")
			}
			rows, err := csv.NewReader(bytes.NewReader(output.Bytes()[3:])).ReadAll()
			if err != nil {
				t.Fatal(err)
			}
			if len(rows) != 4 || !strings.HasPrefix(rows[1][5], "third:") ||
				!strings.HasPrefix(rows[2][5], "second:") || !strings.HasPrefix(rows[3][5], "first:") {
				t.Fatalf("wrong paginated CSV row count: %d", len(rows))
			}

			writer := &concurrentExportWriter{mutate: func() error {
				return db.Create(&model.Transaction{
					ID:              uuid.NewString(),
					UserID:          userID,
					AccountID:       accountID,
					Type:            "expense",
					Amount:          12.34,
					Remark:          "new",
					Source:          "manual",
					TransactionDate: time.Date(2026, 7, 1, 12, 0, 0, 0, time.UTC),
				}).Error
			}}
			if err := exporter.WriteTransactionsCSV(context.Background(), userID, ExportFilter{}, writer); err != nil {
				t.Fatal(err)
			}
			snapshotRows, err := csv.NewReader(bytes.NewReader(writer.output.Bytes()[3:])).ReadAll()
			if err != nil {
				t.Fatal(err)
			}
			if writer.writes < 2 || len(snapshotRows) != 4 || !strings.HasPrefix(snapshotRows[1][5], "third:") ||
				!strings.HasPrefix(snapshotRows[2][5], "second:") || !strings.HasPrefix(snapshotRows[3][5], "first:") {
				t.Fatalf("concurrent export writes=%d rows=%d", writer.writes, len(snapshotRows))
			}

			transactions := NewTransactionService(repos.Transaction, nil, nil, nil, nil, nil)
			request := ListTransactionRequest{Scope: "statistics", Type: "expense", WithSummary: true}
			list, err := transactions.ListWithContext(context.Background(), userID, request)
			if err != nil || list == nil || list.Total != 4 || list.Summary == nil || list.Summary.Expense != 49.36 {
				t.Fatalf("list=%+v err=%v", list, err)
			}

			probeCtx, cancelProbe := context.WithCancel(context.Background())
			probeObserved := false
			callbacks := db.Callback().Row()
			if err := callbacks.Before("gorm:row").Register("test:cancel-server-tag-probe", func(query *gorm.DB) {
				statement := strings.ToLower(query.Statement.SQL.String())
				if strings.Contains(statement, "json_table") || strings.Contains(statement, "server_version_num") {
					probeObserved = true
					cancelProbe()
				}
			}); err != nil {
				t.Fatal(err)
			}
			tagRequest := ListTransactionRequest{Type: "expense", TagName: "no-match"}
			cancelledList, probeErr := transactions.ListWithContext(probeCtx, userID, tagRequest)
			cancelProbe()
			if err := callbacks.Remove("test:cancel-server-tag-probe"); err != nil {
				t.Fatal(err)
			}
			if !probeObserved || !errors.Is(probeErr, context.Canceled) || cancelledList != nil {
				t.Fatalf("tag probe observed=%t list=%+v err=%v", probeObserved, cancelledList, probeErr)
			}
			taggedList, err := transactions.ListWithContext(context.Background(), userID, tagRequest)
			if err != nil || taggedList == nil || taggedList.Total != 0 {
				t.Fatalf("tag query failed after cancellation: list=%+v err=%v", taggedList, err)
			}

			sqlDB.SetMaxOpenConns(1)
			activeCtx, cancelActive := context.WithCancel(context.Background())
			cancelWriter := &cancelDuringExportWriter{cancel: cancelActive}
			err = exporter.WriteTransactionsCSV(activeCtx, userID, ExportFilter{}, cancelWriter)
			cancelActive()
			if !errors.Is(err, context.Canceled) || cancelWriter.output.Len() <= 3 {
				t.Fatalf("active cancellation err=%v bytes=%d", err, cancelWriter.output.Len())
			}
			nextCtx, cancelNext := context.WithTimeout(context.Background(), 5*time.Second)
			nextRepo := repos.Transaction.WithContext(nextCtx)
			err = nextRepo.Create(&model.Transaction{
				ID:              uuid.NewString(),
				UserID:          userID,
				AccountID:       accountID,
				Type:            "expense",
				Amount:          1,
				Source:          "manual",
				TransactionDate: time.Date(2026, 8, 1, 12, 0, 0, 0, time.UTC),
			})
			if err != nil {
				cancelNext()
				t.Fatalf("subsequent write after cancellation: %v", err)
			}
			_, total, err := nextRepo.List(repository.TransactionFilter{UserID: userID, Page: 1, PageSize: 10})
			cancelNext()
			if err != nil || total != 5 {
				t.Fatalf("subsequent read after cancellation total=%d err=%v", total, err)
			}

			ctx, cancel := context.WithCancel(context.Background())
			cancel()
			output.Reset()
			if err := exporter.WriteTransactionsCSV(ctx, userID, ExportFilter{}, &output); !errors.Is(err, context.Canceled) || output.Len() != 0 {
				t.Fatalf("cancelled CSV err=%v bytes=%d", err, output.Len())
			}
			if report, err := exporter.GetYearlyReportWithContext(ctx, userID, 2026); !errors.Is(err, context.Canceled) || report != nil {
				t.Fatalf("cancelled report=%+v err=%v", report, err)
			}
			if years, err := exporter.GetAvailableYearsWithContext(ctx, userID); !errors.Is(err, context.Canceled) || years != nil {
				t.Fatalf("cancelled years=%v err=%v", years, err)
			}
			if list, err := transactions.ListWithContext(ctx, userID, request); !errors.Is(err, context.Canceled) || list != nil {
				t.Fatalf("cancelled transaction list=%+v err=%v", list, err)
			}
		})
	}
}
