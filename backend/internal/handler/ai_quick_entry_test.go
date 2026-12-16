package handler

import (
	"encoding/json"
	"fmt"
	"github.com/gin-gonic/gin"
	"github.com/sky/personal-ledger/internal/middleware"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/service"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

type quickEntryTransport func(*http.Request) (*http.Response, error)

func (f quickEntryTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestAIQuickEntryHTTPPrivacyAndReplay(t *testing.T) {
	h, repos, uid := newAIProviderTestHandler(t)
	db := repos.AIProvider.DB()
	for _, row := range []any{
		&model.Account{UserID: uid, ID: "local-wallet", Name: "never-send-name", Type: "cash"},
		&model.Account{UserID: uid, ID: "other-wallet", Name: "other cash", Type: "cash"},
		&model.Account{UserID: uid, ID: "closed", Name: "closed", Type: "cash", IsArchived: true},
		&model.Category{UserID: uid, ID: "local-food", Name: "餐饮", Type: "expense"},
	} {
		if err := db.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}
	calls := 0
	today := time.Now().Format(time.DateOnly)
	modelResponse := fmt.Sprintf(`{"type":"expense","amount":"12.3","currency":"CNY","date":%q,"merchant":"测试面馆","category":"餐饮","reference":"A012345678","status":"paid","confidence":0.98,"single":true,"uncertain":false}`, today)
	transport := quickEntryTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		payload, _ := io.ReadAll(r.Body)
		if strings.Contains(string(payload), "local-") || strings.Contains(string(payload), "never-send-name") {
			t.Fatal("ledger data sent to model")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(fmt.Sprintf(`{"choices":[{"finish_reason":"stop","message":{"content":%q}}]}`, modelResponse)))}, nil
	})
	h.providerService = service.NewAIProviderService(repos.AIProvider, service.NewOpenAICompatibleClient(&http.Client{Transport: transport}), "synthetic-test-only")
	p, err := h.providerService.Create(uid, service.SaveAIProviderRequest{Name: "test", Enabled: true, BaseURL: "https://api.deepseek.com", Model: "deepseek-flash", APIKey: "example-unit-test"})
	if err != nil {
		t.Fatal(err)
	}
	ledger := service.NewTransactionService(repos.Transaction, repos.Account, repos.Reminder, repos.Lending, repos.FamilyMember, service.NewAccountLogService(repos.AccountLog, repos.Account))
	router := gin.New()
	router.Use(middleware.LimitRequestBody(1 << 20))
	user := uid
	router.Use(func(c *gin.Context) { c.Set("userID", user); c.Next() })
	const path = "/api/v1/ai/quick-entry/recognize"
	router.POST(path, h.RecognizeQuickEntry)
	router.POST("/api/v1/ai/quick-entry/probe", h.ProbeQuickEntry)
	router.POST("/api/v1/transactions", NewTransactionHandler(ledger).Create)
	invoke := func(url, body string, want int) string {
		t.Helper()
		req := httptest.NewRequest("POST", url, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		if len(body) > 6<<20 {
			req.ContentLength = -1
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Code != want {
			t.Fatalf("status %d, want %d: %.300s", w.Code, want, w.Body.String())
		}
		return w.Body.String()
	}
	text := fmt.Sprintf(`{"provider_id":%q,"account_id":"local-wallet","text":"今天 测试面馆 支付成功 12.30 元 单号 A012345678"}`, p.ID)
	user = 0
	invoke(path, text, 401)
	user = uid + 1
	invoke(path, text, 404)
	user = uid
	invoke(path, strings.Replace(text, "{", `{"expected_provider_updated_at":"2024-02-01T00:00:00Z",`, 1), 409)
	invoke(path, strings.Replace(text, "local-wallet", "closed", 1), 404)
	for _, bad := range []string{text + "{}", strings.Replace(text, "{", `{"account_id":"other-wallet",`, 1), strings.Replace(text, "{", `{"image_data_url":"",`, 1), strings.Replace(text, "{", `{"execute":true,`, 1)} {
		invoke(path, bad, 400)
	}
	invoke(path, strings.Repeat("x", 6<<20+1), 413)
	invoke("/api/v1/transactions", strings.Repeat("x", 1<<20+1), 413)
	invoke(path, strings.Repeat(" ", 1<<20)+`{}`, 400)
	if calls != 0 {
		t.Fatal("invalid request reached model")
	}
	check := func(raw string) service.QuickEntryCandidate {
		t.Helper()
		if strings.Contains(raw, "A012345678") || strings.Contains(raw, "单号") {
			t.Fatal("reference leak")
		}
		var reply struct {
			Data service.QuickEntryCandidate `json:"data"`
		}
		if err := json.Unmarshal([]byte(raw), &reply); err != nil {
			t.Fatal(err)
		}
		return reply.Data
	}
	savedProvider, err := repos.AIProvider.GetByID(p.ID)
	if err != nil {
		t.Fatal(err)
	}
	current := strings.Replace(text, "{", fmt.Sprintf(`{"expected_provider_updated_at":%q,`, savedProvider.UpdatedAt.Format(time.RFC3339Nano)), 1)
	c := check(invoke(path, current, 200))
	if !c.AutoEligible || c.Duplicate || c.Amount != "12.30" || c.CategoryID != "local-food" || c.Warnings == nil || len(c.EntryKey) < 64 {
		t.Fatalf("unexpected result %+v", c)
	}
	var count int64
	if err := db.Model(&model.Transaction{}).Count(&count).Error; err != nil || count != 0 {
		t.Fatal("recognition wrote a transaction")
	}
	payload := fmt.Sprintf(`{"type":"expense","amount":12.30,"account_id":"local-wallet","category_id":"local-food","remark":"测试面馆","transaction_date":%q,"idempotency_key":%q}`, today, c.EntryKey)
	invoke("/api/v1/transactions", payload, 201)
	invoke("/api/v1/transactions", payload, 201)
	var a model.Account
	if db.First(&a, "id = ?", "local-wallet").Error != nil || a.CurrentBalance.Cents() != -1230 {
		t.Fatalf("balance %v", a.CurrentBalance)
	}
	if err := db.Model(&model.Transaction{}).Count(&count).Error; err != nil || count != 1 {
		t.Fatal("duplicate entry")
	}
	second := check(invoke(path, strings.Replace(text, "local-wallet", "other-wallet", 1), 200))
	if second.AutoEligible || !second.Duplicate || second.EntryKey != c.EntryKey {
		t.Fatal("unprotected rescan")
	}
	modelResponse = strings.Replace(modelResponse, "A012345678", "B012345678", 1)
	similar := check(invoke(path, strings.Replace(text, "A012345678", "B012345678", 1), 200))
	if similar.Duplicate || similar.AutoEligible || len(similar.Warnings) == 0 {
		t.Fatal("ignored same amount")
	}
	modelResponse = "bad-response-never-echo"
	if strings.Contains(invoke(path, text, 422), "bad-response") {
		t.Fatal("echoed model content")
	}
}
