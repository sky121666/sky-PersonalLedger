package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/sky/personal-ledger/internal/model"
)

func TestLegacyTransactionExportKeepsCSVAndJSONContracts(t *testing.T) {
	handler, repos, userID := newTransactionHandlerForTest(t)
	accountID := createTransactionHandlerAccount(t, repos, userID)
	account, err := repos.Account.GetByID(accountID)
	if err != nil {
		t.Fatal(err)
	}
	account.Name = "旧账户"
	if err := repos.Transaction.DB().Save(account).Error; err != nil {
		t.Fatal(err)
	}
	category := &model.Category{ID: "legacy-csv-category", UserID: userID, Name: "历史分类", Type: "expense"}
	if err := repos.Category.Create(category); err != nil {
		t.Fatal(err)
	}
	for index, source := range []string{"system", "manual"} {
		if err := repos.Transaction.Create(&model.Transaction{
			ID: "legacy-csv-" + source, UserID: userID, AccountID: accountID, CategoryID: &category.ID,
			Type: "expense", Amount: 12.34, TransactionDate: time.Date(2026, 6, index+1, 12, 34, 0, 0, time.Local),
			Remark: "午餐,\"茶\"\n加餐", Source: source, Tags: "[\"历史\"]", Images: "[\"/uploads/example.png\"]",
		}); err != nil {
			t.Fatal(err)
		}
	}
	if err := repos.Category.Delete(category.ID); err != nil {
		t.Fatal(err)
	}
	want := "\ufeff日期,类型,分类,账户,金额,备注\n" +
		"2026-06-02,支出,历史分类,旧账户,12.34,\"午餐,\"\"茶\"\"\n加餐\"\n" +
		"2026-06-01,支出,历史分类,旧账户,12.34,\"午餐,\"\"茶\"\"\n加餐\"\n"
	for _, suffix := range []string{"", "?format=csv", "?format=unknown"} {
		response := performTransactionExportRequest(handler, userID, "/transactions/export"+suffix)
		if response.Code != http.StatusOK || response.Body.String() != want {
			t.Fatalf("legacy CSV %q status=%d bytes=%q", suffix, response.Code, response.Body.String())
		}
		if response.Header().Get("Content-Type") != "text/csv; charset=utf-8" ||
			!strings.Contains(response.Header().Get("Content-Disposition"), "transactions_") {
			t.Fatalf("legacy headers=%v", response.Header())
		}
	}
	response := performTransactionExportRequest(handler, userID, "/transactions/export?format=json")
	var payload struct {
		Code int                 `json:"code"`
		Data []model.Transaction `json:"data"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if response.Code != http.StatusOK || payload.Code != 0 || len(payload.Data) != 2 ||
		payload.Data[0].ID != "legacy-csv-manual" || payload.Data[1].Source != "system" ||
		payload.Data[0].Images != "[\"/uploads/example.png\"]" || payload.Data[0].Account == nil ||
		payload.Data[0].Category == nil || payload.Data[0].Category.Name != "历史分类" {
		t.Fatalf("legacy JSON lost complete transaction fields: %s", response.Body.String())
	}
}

func TestLegacyTransactionExportHonorsRequestCancellation(t *testing.T) {
	handler, _, userID := newTransactionHandlerForTest(t)
	for _, format := range []string{"csv", "json"} {
		ctx, cancel := context.WithCancel(context.Background())
		cancel()
		router := gin.New()
		router.GET("/transactions/export", func(c *gin.Context) {
			c.Set("userID", userID)
			handler.Export(c)
		})
		request := httptest.NewRequest(http.MethodGet, "/transactions/export?format="+format, nil).WithContext(ctx)
		response := httptest.NewRecorder()
		router.ServeHTTP(response, request)
		if response.Code == http.StatusOK || strings.HasPrefix(response.Body.String(), "\ufeff") {
			t.Errorf("cancelled %s export returned success: status=%d body=%q", format, response.Code, response.Body.String())
		}
	}
}
