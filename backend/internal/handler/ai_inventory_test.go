package handler

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/sky/personal-ledger/internal/middleware"
	"github.com/sky/personal-ledger/internal/service"
)

func TestAIInventoryHTTP(t *testing.T) {
	h, repos, uid := newAIProviderTestHandler(t)
	calls := 0
	transport := quickEntryTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		if calls == 2 {
			return nil, fmt.Errorf("offline")
		}
		result := "{}"
		if calls == 3 {
			result = `{"name":"牛奶","kind":"food"}`
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(fmt.Sprintf(`{"choices":[{"finish_reason":"stop","message":{"content":%q}}]}`, result)))}, nil
	})
	h.providerService = service.NewAIProviderService(repos.AIProvider, service.NewOpenAICompatibleClient(&http.Client{Transport: transport}), "synthetic-test-only")
	p, err := h.providerService.Create(uid, service.SaveAIProviderRequest{Name: "test", Enabled: true, BaseURL: "https://api.deepseek.com", Model: "deepseek-flash", APIKey: "synthetic-only"})
	if err != nil {
		t.Fatal(err)
	}
	router := gin.New()
	router.Use(middleware.LimitRequestBody(1<<20), func(c *gin.Context) { c.Set("userID", uid); c.Next() })
	const path = "/api/v1/ai/inventory/recognize"
	router.POST(path, h.RecognizeInventory)
	invoke := func(body string, want int, chunked bool) {
		t.Helper()
		w := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
		if chunked {
			req.ContentLength = -1
		}
		router.ServeHTTP(w, req)
		if w.Code != want {
			t.Fatalf("got %d expected %d: %s", w.Code, want, w.Body.String())
		}
	}
	for _, body := range []string{`{}`, `{"provider_id":" ","text":"x"}`, `{"provider_id":"p","text":"x","image_data_url":""}`, `{"provider_id":"p","text":"x","account_id":"id"}`} {
		invoke(body, 400, false)
	}
	invoke(`{"provider_id":"missing","text":"x"}`, 404, false)
	invoke(fmt.Sprintf(`{"provider_id":%q,"text":"x","expected_provider_updated_at":"stale"}`, p.ID), 409, false)
	valid := fmt.Sprintf(`{"provider_id":%q,"text":"一盒牛奶"}`, p.ID)
	limit := valid + strings.Repeat(" ", int(middleware.QuickEntryBodyLimit)-len(valid))
	invoke(limit+" ", 413, false)
	invoke(limit+" ", 413, true)
	invoke(limit, 422, false)
	invoke(valid, 502, false)
	invoke(valid, 200, false)
	if calls != 3 {
		t.Fatalf("calls=%d", calls)
	}
}
