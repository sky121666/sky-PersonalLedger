package service

import (
	"bytes"
	"context"
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/repository"
)

func TestWriteTransactionsCSVPreservesContentAcrossPages(t *testing.T) {
	exporter, repos, userID := newExportTestService(t)
	accountID := createAccountForTest(t, repos, userID, 100)
	category := &model.Category{ID: "export-historical-category", UserID: userID, Name: "历史分类", Type: "expense"}
	if err := repos.Category.Create(category); err != nil {
		t.Fatal(err)
	}
	otherUser := &model.User{Username: "other-export-user", PasswordHash: "hash"}
	if err := repos.User.Create(otherUser); err != nil {
		t.Fatal(err)
	}
	otherAccountID := createAccountForTest(t, repos, otherUser.ID, 100)
	rows := []model.Transaction{
		{ID: "export-page-1", UserID: userID, AccountID: accountID, CategoryID: &category.ID, Type: "expense", Amount: 12.34, Source: "manual", Remark: "午餐,\"饮料\"\n加餐", TransactionDate: time.Date(2026, 6, 3, 12, 30, 0, 0, time.Local)},
		{ID: "export-page-2", UserID: userID, AccountID: accountID, Type: "income", Amount: 2.50, Source: "manual", Remark: "工资", TransactionDate: time.Date(2026, 6, 2, 12, 0, 0, 0, time.Local)},
		{ID: "export-page-3", UserID: userID, AccountID: accountID, Type: "transfer", Amount: 3, Source: "manual", Remark: "转账", TransactionDate: time.Date(2026, 6, 1, 9, 0, 0, 0, time.Local)},
		{ID: "export-system", UserID: userID, AccountID: accountID, Type: "expense", Amount: 1, Source: "system", Remark: "不导出系统记录", TransactionDate: time.Date(2026, 6, 4, 9, 0, 0, 0, time.Local)},
		{ID: "export-other-user", UserID: otherUser.ID, AccountID: otherAccountID, Type: "expense", Amount: 4, Source: "manual", Remark: "其他用户", TransactionDate: time.Date(2026, 6, 4, 10, 0, 0, 0, time.Local)},
	}
	for index := range rows {
		if err := repos.Transaction.Create(&rows[index]); err != nil {
			t.Fatal(err)
		}
	}
	if err := repos.Category.Delete(category.ID); err != nil {
		t.Fatal(err)
	}

	var output bytes.Buffer
	if err := exporter.WriteTransactionsCSV(context.Background(), userID, ExportFilter{}, &output); err != nil {
		t.Fatal(err)
	}
	if !bytes.HasPrefix(output.Bytes(), []byte{0xEF, 0xBB, 0xBF}) {
		t.Fatal("CSV is missing its UTF-8 BOM")
	}
	parsed, err := csv.NewReader(bytes.NewReader(output.Bytes()[3:])).ReadAll()
	if err != nil {
		t.Fatal(err)
	}
	want := [][]string{
		{"日期", "类型", "分类", "金额", "账户", "备注"},
		{"2026-06-03 12:30", "支出", "历史分类", "12.34", "Wallet cash", "午餐,\"饮料\"\n加餐"},
		{"2026-06-02 12:00", "收入", "", "2.50", "Wallet cash", "工资"},
		{"2026-06-01 09:00", "转账", "", "3.00", "Wallet cash", "转账"},
	}
	if !reflect.DeepEqual(parsed, want) {
		t.Fatalf("CSV rows = %#v, want %#v", parsed, want)
	}
	wantBytes := "\ufeff日期,类型,分类,金额,账户,备注\n" +
		"2026-06-03 12:30,支出,历史分类,12.34,Wallet cash,\"午餐,\"\"饮料\"\"\n加餐\"\n" +
		"2026-06-02 12:00,收入,,2.50,Wallet cash,工资\n" +
		"2026-06-01 09:00,转账,,3.00,Wallet cash,转账\n"
	if output.String() != wantBytes {
		t.Fatalf("CSV bytes = %q, want %q", output.String(), wantBytes)
	}
}

var errExportWrite = errors.New("export output unavailable")

type failingExportWriter struct {
	writes int
}

func (writer *failingExportWriter) Write(data []byte) (int, error) {
	writer.writes++
	if writer.writes == 1 {
		return len(data), nil
	}
	return 0, errExportWrite
}

func TestWriteTransactionsCSVReturnsFlushFailure(t *testing.T) {
	exporter, _, userID := newExportTestService(t)
	err := exporter.WriteTransactionsCSV(context.Background(), userID, ExportFilter{}, &failingExportWriter{})
	if !errors.Is(err, errExportWrite) {
		t.Fatalf("write error = %v, want %v", err, errExportWrite)
	}
}

func TestWriteTransactionsCSVPropagatesLateScanFailure(t *testing.T) {
	exporter, repos, userID := newExportTestService(t)
	accountID := createAccountForTest(t, repos, userID, 100)
	for index := 0; index < 3; index++ {
		if err := repos.Transaction.Create(&model.Transaction{
			ID:              fmt.Sprintf("export-page-failure-%d", index),
			UserID:          userID,
			AccountID:       accountID,
			Type:            "expense",
			Amount:          1,
			Remark:          "first-page-content-" + strings.Repeat("x", 6000),
			Source:          "manual",
			TransactionDate: time.Date(2026, 6, index+1, 12, 0, 0, 0, time.Local),
		}); err != nil {
			t.Fatal(err)
		}
	}
	if err := repos.Transaction.DB().Exec("UPDATE transactions SET amount_cents = ? WHERE id = ?", "invalid", "export-page-failure-0").Error; err != nil {
		t.Fatal(err)
	}

	var output bytes.Buffer
	err := exporter.WriteTransactionsCSV(context.Background(), userID, ExportFilter{}, &output)
	if err == nil || !strings.Contains(err.Error(), "Scan error") {
		t.Fatalf("late scan error=%v, want a conversion failure", err)
	}
	if !strings.Contains(output.String(), "first-page-content-") {
		t.Fatalf("first page was not written before later failure; bytes=%d", output.Len())
	}
}

type shortExportWriter struct{}

func (shortExportWriter) Write(data []byte) (int, error) {
	return len(data) - 1, nil
}

func TestWriteTransactionsCSVReturnsShortBOMWrite(t *testing.T) {
	exporter, _, userID := newExportTestService(t)
	err := exporter.WriteTransactionsCSV(context.Background(), userID, ExportFilter{}, shortExportWriter{})
	if !errors.Is(err, io.ErrShortWrite) {
		t.Fatalf("write error = %v, want %v", err, io.ErrShortWrite)
	}
}

type cancellingExportWriter struct {
	cancel context.CancelFunc
	writes int
}

func (writer *cancellingExportWriter) Write(data []byte) (int, error) {
	writer.writes++
	if writer.writes == 2 {
		writer.cancel()
	}
	return len(data), nil
}

func TestWriteTransactionsCSVObservesCancellationDuringFlush(t *testing.T) {
	exporter, _, userID := newExportTestService(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	err := exporter.WriteTransactionsCSV(ctx, userID, ExportFilter{}, &cancellingExportWriter{cancel: cancel})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("write error = %v, want context.Canceled", err)
	}
}

type concurrentExportWriter struct {
	output bytes.Buffer
	writes int
	mutate func() error
}

type cancelDuringExportWriter struct {
	output bytes.Buffer
	cancel context.CancelFunc
	writes int
}

func (writer *cancelDuringExportWriter) Write(data []byte) (int, error) {
	writer.writes++
	if writer.writes == 2 {
		writer.cancel()
	}
	return writer.output.Write(data)
}

func (writer *concurrentExportWriter) Write(data []byte) (int, error) {
	writer.writes++
	if writer.writes == 2 {
		if err := writer.mutate(); err != nil {
			return 0, err
		}
	}
	return writer.output.Write(data)
}

func TestWriteTransactionsCSVUsesOneSnapshotAcrossPages(t *testing.T) {
	exporter, repos, userID := newExportTestService(t)
	accountID := createAccountForTest(t, repos, userID, 100)
	for index, label := range []string{"A", "B", "C"} {
		if err := repos.Transaction.Create(&model.Transaction{
			ID:              "snapshot-export-" + label,
			UserID:          userID,
			AccountID:       accountID,
			Type:            "expense",
			Amount:          1,
			Remark:          label + strings.Repeat("x", 6000),
			Source:          "manual",
			TransactionDate: time.Date(2026, 6, index+1, 12, 0, 0, 0, time.Local),
		}); err != nil {
			t.Fatal(err)
		}
	}
	writer := &concurrentExportWriter{mutate: func() error {
		return repos.Transaction.Create(&model.Transaction{
			ID:              "snapshot-export-new",
			UserID:          userID,
			AccountID:       accountID,
			Type:            "expense",
			Amount:          2,
			Remark:          "new",
			Source:          "manual",
			TransactionDate: time.Date(2026, 6, 4, 12, 0, 0, 0, time.Local),
		})
	}}
	if err := exporter.WriteTransactionsCSV(context.Background(), userID, ExportFilter{}, writer); err != nil {
		t.Fatal(err)
	}
	rows, err := csv.NewReader(bytes.NewReader(writer.output.Bytes()[3:])).ReadAll()
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 4 || !strings.HasPrefix(rows[1][5], "C") ||
		!strings.HasPrefix(rows[2][5], "B") || !strings.HasPrefix(rows[3][5], "A") {
		t.Fatalf("export did not retain its initial rows exactly once: count=%d", len(rows))
	}
	list, total, err := repos.Transaction.List(repository.TransactionFilter{UserID: userID, Page: 1, PageSize: 10})
	if err != nil || total != 4 || len(list) != 4 || list[0].Remark != "new" {
		t.Fatalf("concurrent write did not persist: total=%d err=%v", total, err)
	}
}

func TestWriteTransactionsCSVReleasesSnapshotAfterCancellation(t *testing.T) {
	exporter, repos, userID := newExportTestService(t)
	accountID := createAccountForTest(t, repos, userID, 100)
	for index := 0; index < 3; index++ {
		if err := repos.Transaction.Create(&model.Transaction{
			ID:              fmt.Sprintf("snapshot-cancel-%d", index),
			UserID:          userID,
			AccountID:       accountID,
			Type:            "expense",
			Amount:          1,
			Remark:          strings.Repeat("x", 6000),
			Source:          "manual",
			TransactionDate: time.Date(2026, 6, index+1, 12, 0, 0, 0, time.Local),
		}); err != nil {
			t.Fatal(err)
		}
	}
	sqlDB, err := repos.Transaction.DB().DB()
	if err != nil {
		t.Fatal(err)
	}
	sqlDB.SetMaxOpenConns(1)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	writer := &cancelDuringExportWriter{cancel: cancel}
	err = exporter.WriteTransactionsCSV(ctx, userID, ExportFilter{}, writer)
	if !errors.Is(err, context.Canceled) || writer.output.Len() <= 3 {
		t.Fatalf("cancelled export err=%v bytes=%d", err, writer.output.Len())
	}

	nextCtx, nextCancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer nextCancel()
	nextRepo := repos.Transaction.WithContext(nextCtx)
	if err := nextRepo.Create(&model.Transaction{
		ID:              "snapshot-after-cancel",
		UserID:          userID,
		AccountID:       accountID,
		Type:            "expense",
		Amount:          1,
		Source:          "manual",
		TransactionDate: time.Date(2026, 6, 4, 12, 0, 0, 0, time.Local),
	}); err != nil {
		t.Fatalf("subsequent write failed after cancellation: %v", err)
	}
	_, total, err := nextRepo.List(repository.TransactionFilter{UserID: userID, Page: 1, PageSize: 10})
	if err != nil || total != 4 {
		t.Fatalf("subsequent read total=%d err=%v", total, err)
	}
}

func TestExportServiceLegacyMethodsPreserveRepositoryContext(t *testing.T) {
	_, repos, userID := newExportTestService(t)
	ctx, cancel := context.WithCancel(context.Background())
	repo := repository.NewTransactionRepository(repos.Transaction.DB().WithContext(ctx))
	exporter := NewExportService(repo, repos.Category, repos.Account)
	cancel()

	if _, err := exporter.ExportTransactionsCSV(userID, ExportFilter{}); !errors.Is(err, context.Canceled) {
		t.Errorf("CSV error = %v, want context.Canceled", err)
	}
	if _, err := exporter.GetYearlyReport(userID, 2026); !errors.Is(err, context.Canceled) {
		t.Errorf("yearly report error = %v, want context.Canceled", err)
	}
	if _, err := exporter.GetAvailableYears(userID); !errors.Is(err, context.Canceled) {
		t.Errorf("available years error = %v, want context.Canceled", err)
	}
}
