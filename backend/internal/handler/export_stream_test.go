package handler

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/sky/personal-ledger/internal/model"
	"gorm.io/gorm"
)

func TestExportCSVStopsWhenRequestIsCancelledDuringQuery(t *testing.T) {
	handler, repos, userID := newExportHandlerForTest(t)
	accountID := createTransactionHandlerAccount(t, repos, userID)
	if err := repos.Transaction.Create(&model.Transaction{
		ID:              "cancelled-export",
		UserID:          userID,
		AccountID:       accountID,
		Type:            "expense",
		Amount:          12.34,
		Remark:          "cancelled-export-record",
		Source:          "manual",
		TransactionDate: time.Date(2026, 6, 1, 12, 0, 0, 0, time.Local),
	}); err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	cancelledDuringQuery := false
	callbacks := repos.Transaction.DB().Callback().Row()
	if err := callbacks.Before("gorm:row").Register("test:cancel-export-request", func(query *gorm.DB) {
		if query.Statement.TableExpr != nil && strings.Contains(query.Statement.TableExpr.SQL, "csv_transactions") && !cancelledDuringQuery {
			cancelledDuringQuery = true
			cancel()
		}
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = callbacks.Remove("test:cancel-export-request")
	})

	router := gin.New()
	router.GET("/export/transactions/csv", func(c *gin.Context) {
		c.Set("userID", userID)
		handler.ExportCSV(c)
	})
	request := httptest.NewRequest(http.MethodGet, "/export/transactions/csv", nil).WithContext(ctx)
	response := httptest.NewRecorder()
	router.ServeHTTP(response, request)

	if !cancelledDuringQuery {
		t.Fatal("the transaction query was not observed")
	}
	if response.Code == http.StatusOK || strings.Contains(response.Body.String(), "cancelled-export-record") {
		t.Fatalf("cancelled request returned a successful export: status=%d body=%q", response.Code, response.Body.String())
	}
}

func TestExportCSVDoesNotPublishPartialFileOnQueryFailure(t *testing.T) {
	handler, repos, userID := newExportHandlerForTest(t)
	tempDir := t.TempDir()
	t.Setenv("TMPDIR", tempDir)
	queryCount := 0
	callbacks := repos.Transaction.DB().Callback().Row()
	if err := callbacks.Before("gorm:row").Register("test:fail-export-query", func(query *gorm.DB) {
		if query.Statement.TableExpr != nil && strings.Contains(query.Statement.TableExpr.SQL, "csv_transactions") {
			queryCount++
			query.AddError(errors.New("simulated database failure"))
		}
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = callbacks.Remove("test:fail-export-query")
	})

	response := performExportCSVRequest(handler, userID, "/export/transactions/csv")
	if queryCount != 1 {
		t.Fatalf("transaction query count = %d, want 1", queryCount)
	}
	if response.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500; body=%q", response.Code, response.Body.String())
	}
	if strings.HasPrefix(response.Body.String(), "\ufeff") || response.Header().Get("Content-Disposition") != "" {
		t.Fatalf("failure published CSV headers or body: headers=%v body=%q", response.Header(), response.Body.String())
	}
	assertNoExportTemporaryFiles(t, tempDir)
}

func TestExportCSVDoesNotPublishEarlierRowsWhenLateScanFails(t *testing.T) {
	handler, repos, userID := newExportHandlerForTest(t)
	accountID := createTransactionHandlerAccount(t, repos, userID)
	rows := make([]model.Transaction, 10001)
	for index := range rows {
		rows[index] = model.Transaction{
			ID:              fmt.Sprintf("export-later-failure-%05d", index),
			UserID:          userID,
			AccountID:       accountID,
			Type:            "expense",
			Amount:          1,
			Remark:          "first-page-private-record",
			Source:          "manual",
			TransactionDate: time.Date(2026, 6, 1, 12, 0, 0, 0, time.Local),
		}
	}
	if err := repos.Transaction.DB().CreateInBatches(&rows, 100).Error; err != nil {
		t.Fatal(err)
	}
	tempDir := t.TempDir()
	t.Setenv("TMPDIR", tempDir)
	if err := repos.Transaction.DB().Exec("UPDATE transactions SET amount_cents = ? WHERE id = ?", "invalid", "export-later-failure-00000").Error; err != nil {
		t.Fatal(err)
	}

	response := performExportCSVRequest(handler, userID, "/export/transactions/csv")
	if response.Code != http.StatusInternalServerError {
		t.Fatalf("status=%d body=%q", response.Code, response.Body.String())
	}
	if strings.Contains(response.Body.String(), "first-page-private-record") ||
		strings.HasPrefix(response.Body.String(), "\ufeff") || response.Header().Get("Content-Disposition") != "" {
		t.Fatalf("failure published a partial CSV: headers=%v body=%q", response.Header(), response.Body.String())
	}
	assertNoExportTemporaryFiles(t, tempDir)
}

func TestExportCSVValidatesDateBeforeOpeningTemporaryFile(t *testing.T) {
	handler, _, userID := newExportHandlerForTest(t)
	t.Setenv("TMPDIR", filepath.Join(t.TempDir(), "missing-directory"))

	invalid := performExportCSVRequest(handler, userID, "/export/transactions/csv?start_date=invalid")
	if invalid.Code != http.StatusBadRequest {
		t.Fatalf("invalid date status=%d, want 400; body=%q", invalid.Code, invalid.Body.String())
	}
	valid := performExportCSVRequest(handler, userID, "/export/transactions/csv?start_date=2026-06-01")
	if runtime.GOOS != "windows" && valid.Code != http.StatusInternalServerError {
		t.Fatalf("unavailable temporary storage status=%d, want 500; body=%q", valid.Code, valid.Body.String())
	}
	if runtime.GOOS == "windows" && valid.Code != http.StatusOK {
		t.Fatalf("memory staging status=%d, want 200; body=%q", valid.Code, valid.Body.String())
	}
}

func TestMemoryExportStageDoesNotRequireTemporaryStorage(t *testing.T) {
	t.Setenv("TMPDIR", filepath.Join(t.TempDir(), "missing-directory"))
	stage, err := newExportStage(true)
	if err != nil {
		t.Fatal(err)
	}
	defer stage.Close()
	if _, err := stage.Write([]byte("first page\nsecond page\n")); err != nil {
		t.Fatal(err)
	}
	reader, size, err := stage.reader()
	if err != nil {
		t.Fatal(err)
	}
	data, err := io.ReadAll(reader)
	if err != nil || string(data) != "first page\nsecond page\n" || int64(len(data)) != size {
		t.Fatalf("staged bytes=%q size=%d err=%v", data, size, err)
	}
}

func TestExportCSVReturnsCompleteDownloadAndRemovesTemporaryFile(t *testing.T) {
	handler, _, userID := newExportHandlerForTest(t)
	tempDir := t.TempDir()
	t.Setenv("TMPDIR", tempDir)

	response := performExportCSVRequest(handler, userID, "/export/transactions/csv")
	if response.Code != http.StatusOK || !strings.HasPrefix(response.Body.String(), "\ufeff") {
		t.Fatalf("status=%d body=%q, want a complete CSV", response.Code, response.Body.String())
	}
	if response.Header().Get("Content-Type") != "text/csv; charset=utf-8" ||
		!strings.Contains(response.Header().Get("Content-Disposition"), "transactions_") ||
		response.Header().Get("Content-Length") != strconv.Itoa(response.Body.Len()) {
		t.Fatalf("unexpected CSV response headers: %v", response.Header())
	}
	assertNoExportTemporaryFiles(t, tempDir)
}

func assertNoExportTemporaryFiles(t *testing.T, directory string) {
	t.Helper()
	files, err := filepath.Glob(filepath.Join(directory, ".personal-ledger-export-*.csv"))
	if err != nil {
		t.Fatal(err)
	}
	if len(files) != 0 {
		t.Fatalf("export temporary files remain: %v", files)
	}
}

func TestReportReadsStopWhenRequestIsCancelledDuringQuery(t *testing.T) {
	for _, testCase := range []struct {
		name   string
		target string
		handle func(*ExportHandler, *gin.Context)
	}{
		{"yearly", "/export/report/yearly?year=2026", (*ExportHandler).GetYearlyReport},
		{"years", "/export/years", (*ExportHandler).GetAvailableYears},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			handler, repos, userID := newExportHandlerForTest(t)
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			cancelledDuringQuery := false
			callbacks := repos.Transaction.DB().Callback().Row()
			if err := callbacks.Before("gorm:row").Register("test:cancel-report-request", func(query *gorm.DB) {
				if query.Statement.Table == "transactions" && !cancelledDuringQuery {
					cancelledDuringQuery = true
					cancel()
				}
			}); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				_ = callbacks.Remove("test:cancel-report-request")
			})

			router := gin.New()
			router.GET(strings.Split(testCase.target, "?")[0], func(c *gin.Context) {
				c.Set("userID", userID)
				testCase.handle(handler, c)
			})
			request := httptest.NewRequest(http.MethodGet, testCase.target, nil).WithContext(ctx)
			response := httptest.NewRecorder()
			router.ServeHTTP(response, request)

			if !cancelledDuringQuery {
				t.Fatal("the report query was not observed")
			}
			if response.Code == http.StatusOK {
				t.Fatalf("cancelled request returned success: body=%q", response.Body.String())
			}
		})
	}
}

type cancellingExportResponseWriter struct {
	http.ResponseWriter
	cancel context.CancelFunc
}

func (writer *cancellingExportResponseWriter) Write(data []byte) (int, error) {
	written, err := writer.ResponseWriter.Write(data)
	writer.cancel()
	return written, err
}

func TestExportCSVStopsSendingWhenClientCancels(t *testing.T) {
	handler, repos, userID := newExportHandlerForTest(t)
	accountID := createTransactionHandlerAccount(t, repos, userID)
	rows := make([]model.Transaction, 200)
	for index := range rows {
		rows[index] = model.Transaction{
			ID:              fmt.Sprintf("cancel-download-%04d", index),
			UserID:          userID,
			AccountID:       accountID,
			Type:            "expense",
			Amount:          1,
			Remark:          strings.Repeat("x", 1024),
			Source:          "manual",
			TransactionDate: time.Date(2026, 6, 1, 12, 0, 0, 0, time.Local),
		}
	}
	if err := repos.Transaction.DB().CreateInBatches(&rows, 100).Error; err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	router := gin.New()
	router.GET("/export/transactions/csv", func(c *gin.Context) {
		c.Set("userID", userID)
		handler.ExportCSV(c)
	})
	request := httptest.NewRequest(http.MethodGet, "/export/transactions/csv", nil).WithContext(ctx)
	response := httptest.NewRecorder()
	router.ServeHTTP(&cancellingExportResponseWriter{ResponseWriter: response, cancel: cancel}, request)
	total, err := strconv.Atoi(response.Header().Get("Content-Length"))
	if err != nil {
		t.Fatal(err)
	}
	if response.Body.Len() == 0 || response.Body.Len() >= total {
		t.Fatalf("cancelled download sent %d bytes, want fewer than declared %d", response.Body.Len(), total)
	}
}
