package service

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"path/filepath"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/database"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/repository"
)

type exportScaleCounter struct {
	rows int
}

func (counter *exportScaleCounter) Write(data []byte) (int, error) {
	counter.rows += bytes.Count(data, []byte{'\n'})
	return len(data), nil
}

func BenchmarkLedgerExportScale(b *testing.B) {
	for _, count := range []int{10_000, 100_000} {
		b.Run(fmt.Sprintf("transactions_%d", count), func(b *testing.B) {
			b.StopTimer()
			db, err := database.Init(filepath.Join(b.TempDir(), "ledger.db"))
			if err != nil {
				b.Fatal(err)
			}
			sqlDB, err := db.DB()
			if err != nil {
				b.Fatal(err)
			}
			b.Cleanup(func() {
				if err := sqlDB.Close(); err != nil {
					b.Error(err)
				}
			})
			repos := repository.NewRepositories(db)
			user := &model.User{Username: "export-benchmark-" + uuid.NewString(), PasswordHash: "hash"}
			if err := repos.User.Create(user); err != nil {
				b.Fatal(err)
			}
			account := &model.Account{ID: uuid.NewString(), UserID: user.ID, Name: "Wallet", Type: "cash"}
			if err := repos.Account.Create(account); err != nil {
				b.Fatal(err)
			}
			start := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
			for offset := 0; offset < count; offset += 500 {
				batch := make([]model.Transaction, min(500, count-offset))
				for index := range batch {
					sequence := offset + index
					batch[index] = model.Transaction{
						ID:              fmt.Sprintf("export-benchmark-%06d", sequence),
						UserID:          user.ID,
						AccountID:       account.ID,
						Type:            "expense",
						Amount:          12.34,
						Remark:          "benchmark transaction",
						Source:          "manual",
						TransactionDate: start.Add(time.Duration(sequence%365) * 24 * time.Hour),
					}
				}
				if err := db.Create(&batch).Error; err != nil {
					b.Fatal(err)
				}
			}
			exporter := NewExportService(repos.Transaction, repos.Category, repos.Account)
			counter := &exportScaleCounter{}
			if err := exporter.WriteTransactionsCSV(context.Background(), user.ID, ExportFilter{}, counter); err != nil {
				b.Fatal(err)
			}
			if counter.rows != count+1 {
				b.Fatalf("CSV rows=%d, want %d", counter.rows, count+1)
			}
			b.ReportAllocs()
			b.ResetTimer()
			b.StartTimer()
			for iteration := 0; iteration < b.N; iteration++ {
				if err := exporter.WriteTransactionsCSV(context.Background(), user.ID, ExportFilter{}, io.Discard); err != nil {
					b.Fatal(err)
				}
			}
			b.StopTimer()
			b.ReportMetric(float64(count), "fixture_rows")
		})
	}
}
