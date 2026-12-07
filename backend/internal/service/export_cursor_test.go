package service

import (
	"bytes"
	"context"
	"encoding/csv"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/repository"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

type exportQueryLog struct {
	logger.Interface
	statements []string
}

func (log *exportQueryLog) Trace(_ context.Context, _ time.Time, query func() (string, int64), _ error) {
	statement, _ := query()
	log.statements = append(log.statements, statement)
}

func TestCSVExportReadsOneProjectionWithoutCountOrOffset(t *testing.T) {
	_, repos, userID := newExportTestService(t)
	accountID := createAccountForTest(t, repos, userID, 100)
	date := time.Date(2026, 6, 1, 12, 0, 0, 123456000, time.UTC)
	for index := 0; index < 7; index++ {
		if err := repos.Transaction.Create(&model.Transaction{
			ID: fmt.Sprintf("csv-tie-%d", index), UserID: userID, AccountID: accountID,
			Type: "expense", Amount: 12.34, TransactionDate: date, CreatedAt: date,
			Remark: fmt.Sprintf("row-%d", index), Images: strings.Repeat("unused", 1000),
			Source: "manual",
		}); err != nil {
			t.Fatal(err)
		}
	}
	queries := &exportQueryLog{Interface: logger.Default}
	db := repos.Transaction.DB().Session(&gorm.Session{Logger: queries})
	exporter := NewExportService(repository.NewTransactionRepository(db), repos.Category, repos.Account)
	var output bytes.Buffer
	if err := exporter.WriteTransactionsCSV(context.Background(), userID, ExportFilter{}, &output); err != nil {
		t.Fatal(err)
	}
	rows, err := csv.NewReader(bytes.NewReader(output.Bytes()[3:])).ReadAll()
	if err != nil || len(rows) != 8 {
		t.Fatalf("rows=%d err=%v", len(rows), err)
	}
	for index := 0; index < 7; index++ {
		if rows[index+1][5] != fmt.Sprintf("row-%d", 6-index) {
			t.Fatalf("same-date rows lost their stable order: %v", rows)
		}
	}
	if len(queries.statements) != 1 {
		t.Fatalf("export executed %d SQL reads, want one bounded projection; SQL=%v", len(queries.statements), queries.statements)
	}
	statement := strings.ToLower(queries.statements[0])
	for _, unwanted := range []string{"count(", " offset ", "images", "tags", "current_balance_cents"} {
		if strings.Contains(statement, unwanted) {
			t.Errorf("CSV read includes unnecessary work %q: %s", unwanted, statement)
		}
	}
}

func TestCSVConcurrentExportsKeepIndependentUsersAndFilters(t *testing.T) {
	exporter, repos, userID := newExportTestService(t)
	accountID := createAccountForTest(t, repos, userID, 100)
	otherUser := &model.User{Username: "csv-concurrent-other", PasswordHash: "hash"}
	if err := repos.User.Create(otherUser); err != nil {
		t.Fatal(err)
	}
	otherAccount := createAccountForTest(t, repos, otherUser.ID, 100)
	for index, owner := range []uint{userID, otherUser.ID} {
		account := accountID
		if index == 1 {
			account = otherAccount
		}
		for _, kind := range []string{"expense", "income"} {
			if err := repos.Transaction.Create(&model.Transaction{
				ID: fmt.Sprintf("parallel-%d-%s", index, kind), UserID: owner, AccountID: account,
				Type: kind, Amount: 12.34, Remark: fmt.Sprintf("owner-%d-%s", index, kind),
				TransactionDate: time.Date(2026, 6, 1, 0, 0, 0, 0, time.UTC),
			}); err != nil {
				t.Fatal(err)
			}
		}
	}
	var wait sync.WaitGroup
	for index := 0; index < 8; index++ {
		owner, account, marker := userID, accountID, "owner-0-expense"
		if index%2 == 1 {
			owner, account, marker = otherUser.ID, otherAccount, "owner-1-expense"
		}
		wait.Add(1)
		go func() {
			defer wait.Done()
			var output bytes.Buffer
			err := exporter.WriteTransactionsCSV(context.Background(), owner, ExportFilter{Type: "expense", AccountID: account}, &output)
			if err != nil {
				t.Error(err)
				return
			}
			rows, err := csv.NewReader(bytes.NewReader(output.Bytes()[3:])).ReadAll()
			if err != nil || len(rows) != 2 || rows[1][5] != marker {
				t.Errorf("concurrent export rows=%v err=%v", rows, err)
			}
		}()
	}
	wait.Wait()
}
