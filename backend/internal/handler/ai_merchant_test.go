package handler

import (
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
)

func TestAIMerchantHTTP(t *testing.T) {
	h, repos, uid := newAIProviderTestHandler(t)
	db := repos.AIProvider.DB()
	cat := "food"
	for _, row := range []any{
		&model.Account{UserID: uid, ID: "cash", Type: "cash", Name: "local-only"},
		&model.Category{UserID: uid, ID: cat, Type: "expense", Name: "餐饮"},
		&model.Transaction{ID: "one", UserID: uid, AccountID: "cash", CategoryID: &cat, Type: "expense", Amount: money.FromCents(10), Remark: "测试商户"},
	} {
		if err := db.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}
	user := uid
	r := gin.New()
	r.POST("/merchant", func(c *gin.Context) { c.Set("userID", user); h.SetMerchantPreference(c) })
	invoke := func(body string, status int, fragment string) {
		t.Helper()
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest("POST", "/merchant", strings.NewReader(body)))
		got := w.Body.String()
		if w.Code != status || !strings.Contains(got, fragment) || strings.Contains(got, "测试商户") || strings.Contains(got, "local-only") {
			t.Fatalf("%d %s", w.Code, got)
		}
	}
	const remember = `{"action":"remember","merchant":"测试商户","type":"expense","account_id":"cash","category_id":"food"}`
	const forget = `{"action":"forget","merchant":"测试商户","type":"expense"}`
	user = 0
	invoke(remember, 401, "")
	user = uid
	for _, bad := range []string{forget, strings.Replace(remember, "cash", "other", 1), strings.Replace(remember, "expense", "income", 1), strings.Replace(remember, "remember", "unknown", 1), remember[:len(remember)-1] + `,"user_id":1}`, remember[:len(remember)-1] + `,"type":"expense"}`, forget[:len(forget)-1] + `,"account_id":""}`} {
		invoke(bad, 400, "")
	}
	invoke(remember, 200, `"data":{"remembered":true}`)
	invoke(forget, 200, `"data":{"remembered":false}`)
}
