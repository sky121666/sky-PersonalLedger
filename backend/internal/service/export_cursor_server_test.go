package service

import (
	"bytes"
	"context"
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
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

func TestCSVCursorDatabaseBoundaries(t *testing.T) {
	for _, driver := range []string{"sqlite", "postgres", "mysql"} {
		t.Run(driver, func(t *testing.T) {
			var db *gorm.DB
			var err error
			if driver == "sqlite" {
				db, err = database.Init(filepath.Join(t.TempDir(), "csv.db"))
			} else {
				dsn := strings.TrimSpace(os.Getenv("LEDGER_TEST_" + strings.ToUpper(driver) + "_DSN"))
				if dsn == "" {
					t.Skip("dedicated test database DSN not supplied")
				}
				db, err = database.InitWithConfig(config.DatabaseConfig{Driver: driver, DSN: dsn, MaxOpenConns: 4, MaxIdleConns: 2})
			}
			if err != nil {
				t.Fatal(err)
			}
			pool, err := db.DB()
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = pool.Close() })

			t.Run("stable_ties_and_projection_ownership", func(t *testing.T) {
				repos, userID, accountID := newAggregateServerFixture(t, db)
				_, otherID, otherAccountID := newAggregateServerFixture(t, db)
				t.Cleanup(func() {
					if err := db.Unscoped().Where("user_id = ?", userID).Delete(&model.Transaction{}).Error; err != nil {
						t.Error(err)
					}
				})
				historical := &model.Category{ID: uuid.NewString(), UserID: userID, Name: "历史分类", Type: "expense"}
				foreign := &model.Category{ID: uuid.NewString(), UserID: otherID, Name: "foreign-category", Type: "expense"}
				for _, category := range []*model.Category{historical, foreign} {
					if err := repos.Category.Create(category); err != nil {
						t.Fatal(err)
					}
				}
				if err := repos.Category.Delete(historical.ID); err != nil {
					t.Fatal(err)
				}
				date := time.Date(2026, 6, 1, 12, 0, 0, 123456000, time.UTC)
				prefix := uuid.NewString()[:28]
				for index := 0; index < 9; index++ {
					owner, account, category, source := userID, accountID, &historical.ID, "manual"
					switch index {
					case 0:
						owner, account = otherID, otherAccountID
					case 1:
						source = "system"
					case 2:
						account, category = otherAccountID, &foreign.ID
					case 3:
						category = nil
					}
					if err := repos.Transaction.Create(&model.Transaction{
						ID: fmt.Sprintf("%s%08d", prefix, index), UserID: owner, AccountID: account, CategoryID: category,
						Type: "expense", Amount: 12.34, TransactionDate: date, CreatedAt: date,
						Remark: fmt.Sprintf("row-%d", index), Source: source,
					}); err != nil {
						t.Fatal(err)
					}
				}
				exporter := NewExportService(repos.Transaction, repos.Category, repos.Account)
				var output bytes.Buffer
				if err := exporter.WriteTransactionsCSV(context.Background(), userID, ExportFilter{}, &output); err != nil {
					t.Fatal(err)
				}
				rows := readCursorCSV(t, output.Bytes())
				if len(rows) != 8 {
					t.Fatalf("row count=%d, want header plus 7", len(rows))
				}
				for index := 0; index < 7; index++ {
					if rows[index+1][5] != fmt.Sprintf("row-%d", 8-index) {
						t.Fatalf("lost or reordered equal timestamps: %v", rows)
					}
				}
				if rows[1][2] != "历史分类" || rows[6][2] != "" || rows[7][2] != "" || rows[7][4] != "" {
					t.Fatalf("historical/foreign references changed: %v", rows)
				}
				transactions := NewTransactionService(repos.Transaction, nil, nil, nil, nil, nil)
				output.Reset()
				if err := transactions.WriteExportCSV(context.Background(), userID, nil, nil, &output); err != nil {
					t.Fatal(err)
				}
				legacyRows := readCursorCSV(t, output.Bytes())
				if len(legacyRows) != 9 || strings.Join(legacyRows[0], ",") != "日期,类型,分类,账户,金额,备注" {
					t.Fatalf("legacy export excluded system rows or changed columns: %v", legacyRows)
				}
				for _, row := range legacyRows[1:] {
					if row[0] != "2026-06-01" || row[4] != "12.34" {
						t.Fatalf("legacy date/amount changed: %v", row)
					}
				}
			})

			t.Run("snapshot_mutation_and_failure_recovery", func(t *testing.T) {
				repos, userID, accountID := newAggregateServerFixture(t, db)
				category := &model.Category{ID: uuid.NewString(), UserID: userID, Name: "before-category", Type: "expense"}
				if err := repos.Category.Create(category); err != nil {
					t.Fatal(err)
				}
				ids := []string{uuid.NewString(), uuid.NewString(), uuid.NewString()}
				for index, id := range ids {
					if err := repos.Transaction.Create(&model.Transaction{
						ID: id, UserID: userID, AccountID: accountID, CategoryID: &category.ID,
						Type: "expense", Amount: 12.34,
						TransactionDate: time.Date(2026, 6, index+1, 12, 0, 0, 0, time.UTC),
						Remark:          fmt.Sprintf("before-%d:", index) + strings.Repeat("x", 6000),
					}); err != nil {
						t.Fatal(err)
					}
				}
				mutated := false
				writer := &concurrentExportWriter{mutate: func() error {
					mutated = true
					return db.Transaction(func(writeDB *gorm.DB) error {
						if err := writeDB.Model(&model.Transaction{}).Where("id = ?", ids[0]).Update("remark", "after-update").Error; err != nil {
							return err
						}
						if err := writeDB.Delete(&model.Transaction{}, "id = ?", ids[1]).Error; err != nil {
							return err
						}
						if err := writeDB.Model(&model.Category{}).Where("id = ?", category.ID).Update("name", "after-category").Error; err != nil {
							return err
						}
						if err := writeDB.Model(&model.Account{}).Where("id = ?", accountID).Update("name", "after-account").Error; err != nil {
							return err
						}
						return writeDB.Create(&model.Transaction{
							ID: uuid.NewString(), UserID: userID, AccountID: accountID, Type: "expense", Amount: 1,
							Remark: "after-insert", TransactionDate: time.Date(2026, 7, 1, 12, 0, 0, 0, time.UTC),
						}).Error
					})
				}}
				ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
				defer cancel()
				exporter := NewExportService(repos.Transaction, repos.Category, repos.Account)
				if err := exporter.WriteTransactionsCSV(ctx, userID, ExportFilter{}, writer); err != nil {
					t.Fatal(err)
				}
				rows := readCursorCSV(t, writer.output.Bytes())
				if !mutated || len(rows) != 4 {
					t.Fatalf("mutation=%t rows=%d", mutated, len(rows))
				}
				for index, row := range rows[1:] {
					if !strings.HasPrefix(row[5], fmt.Sprintf("before-%d:", 2-index)) || row[2] != "before-category" || row[4] != "Wallet cash" {
						t.Fatalf("mixed snapshot content: %v", row)
					}
				}
				var after bytes.Buffer
				if err := exporter.WriteTransactionsCSV(ctx, userID, ExportFilter{}, &after); err != nil {
					t.Fatal(err)
				}
				afterRows := readCursorCSV(t, after.Bytes())
				if len(afterRows) != 4 || afterRows[1][5] != "after-insert" || afterRows[2][2] != "after-category" ||
					afterRows[2][4] != "after-account" || afterRows[3][5] != "after-update" {
					t.Fatalf("committed mutation was not visible to next export: %v", afterRows)
				}
				pool.SetMaxOpenConns(1)
				cancelCtx, cancelActive := context.WithCancel(context.Background())
				err := exporter.WriteTransactionsCSV(cancelCtx, userID, ExportFilter{}, &cancelDuringExportWriter{cancel: cancelActive})
				cancelActive()
				if !errors.Is(err, context.Canceled) {
					t.Fatalf("active cursor cancellation=%v", err)
				}
				if err := exporter.WriteTransactionsCSV(ctx, userID, ExportFilter{}, &failingExportWriter{}); !errors.Is(err, errExportWrite) {
					t.Fatalf("writer failure=%v", err)
				}
				if err := exporter.WriteTransactionsCSV(ctx, userID, ExportFilter{}, io.Discard); err != nil {
					t.Fatalf("single connection could not export after cancellation/error: %v", err)
				}
				next := repository.NewTransactionRepository(db.WithContext(ctx))
				if err := next.Create(&model.Transaction{ID: uuid.NewString(), UserID: userID, AccountID: accountID,
					Type: "expense", Amount: 1, TransactionDate: time.Now()}); err != nil {
					t.Fatalf("single connection could not write after cancellation/error: %v", err)
				}
				if inUse := pool.Stats().InUse; inUse != 0 {
					t.Fatalf("cursor leaked %d pooled connections", inUse)
				}
			})

			t.Run("large_rows_parallel_exports", func(t *testing.T) {
				pool.SetMaxOpenConns(4)
				repos, userID, accountID := newAggregateServerFixture(t, db)
				date := time.Date(2026, 6, 1, 12, 0, 0, 123456000, time.UTC)
				prefix := uuid.NewString()[:28]
				const count = 10003
				for offset := 0; offset < count; offset += 500 {
					batch := make([]model.Transaction, min(500, count-offset))
					for index := range batch {
						sequence := offset + index
						kind := "expense"
						if sequence%2 == 1 {
							kind = "income"
						}
						batch[index] = model.Transaction{
							ID: fmt.Sprintf("%s%08d", prefix, sequence), UserID: userID, AccountID: accountID,
							Type: kind, Amount: 12.34, TransactionDate: date, CreatedAt: date,
							Remark: fmt.Sprintf("row-%05d", sequence), Images: strings.Repeat("unused", 100),
						}
					}
					if err := db.Create(&batch).Error; err != nil {
						t.Fatal(err)
					}
				}
				ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
				defer cancel()
				exporter := NewExportService(repos.Transaction, repos.Category, repos.Account)
				var output bytes.Buffer
				if err := exporter.WriteTransactionsCSV(ctx, userID, ExportFilter{}, &output); err != nil {
					t.Fatal(err)
				}
				rows := readCursorCSV(t, output.Bytes())
				if len(rows) != count+1 {
					t.Fatalf("large ledger rows=%d, want %d", len(rows), count+1)
				}
				for index, row := range rows[1:] {
					if row[5] != fmt.Sprintf("row-%05d", count-index-1) {
						t.Fatalf("large tie group lost or duplicated a row at %d: %v", index, row)
					}
				}
				ready := make(chan struct{})
				results := make(chan error, 3)
				for _, kind := range []string{"expense", "income", "cancel"} {
					go func() {
						<-ready
						if kind == "cancel" {
							cancelCtx, cancelRequest := context.WithCancel(ctx)
							defer cancelRequest()
							err := exporter.WriteTransactionsCSV(cancelCtx, userID, ExportFilter{}, &cancelDuringExportWriter{cancel: cancelRequest})
							if !errors.Is(err, context.Canceled) {
								results <- fmt.Errorf("parallel cancellation=%v", err)
								return
							}
							results <- nil
							return
						}
						counter := &exportScaleCounter{}
						err := exporter.WriteTransactionsCSV(ctx, userID, ExportFilter{Type: kind}, counter)
						want := 5003
						if kind == "income" {
							want = 5002
						}
						if err == nil && counter.rows != want {
							err = fmt.Errorf("%s rows=%d, want %d", kind, counter.rows, want)
						}
						results <- err
					}()
				}
				close(ready)
				for index := 0; index < 3; index++ {
					if err := <-results; err != nil {
						t.Error(err)
					}
				}
				t.Logf("connections still in use immediately after concurrent cancellation: %d", pool.Stats().InUse)
				pool.SetMaxIdleConns(0)
				pool.SetMaxOpenConns(1)
				recoveryCtx, cancelRecovery := context.WithTimeout(context.Background(), 2*time.Second)
				defer cancelRecovery()
				var recoveredCount int64
				if err := db.WithContext(recoveryCtx).Model(&model.Transaction{}).Where("user_id = ?", userID).Count(&recoveredCount).Error; err != nil || recoveredCount != count {
					t.Fatalf("single connection did not recover after parallel cancellation: count=%d err=%v", recoveredCount, err)
				}
				if inUse := pool.Stats().InUse; inUse != 0 {
					t.Fatalf("parallel exports leaked %d connections", inUse)
				}
			})
		})
	}
}

func readCursorCSV(t *testing.T, data []byte) [][]string {
	t.Helper()
	if !bytes.HasPrefix(data, []byte{0xEF, 0xBB, 0xBF}) {
		t.Fatal("CSV BOM missing")
	}
	rows, err := csv.NewReader(bytes.NewReader(data[3:])).ReadAll()
	if err != nil {
		t.Fatal(err)
	}
	return rows
}
