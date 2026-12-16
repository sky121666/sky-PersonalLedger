package handler

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/service"
)

func TestAccountAdjustmentContract(t *testing.T) {
	h, r, user := newAccountHandlerForTest(t)
	if err := r.Account.DB().Create(&model.Account{ID: "wallet", Type: "cash", Name: "Wallet", UserID: user, CurrentBalance: 1.23}).Error; err != nil {
		t.Fatal(err)
	}
	post := func(owner uint, body string, status int) string {
		t.Helper()
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Set("userID", owner)
		c.Params = gin.Params{{Key: "id", Value: "wallet"}}
		c.Request = httptest.NewRequest("POST", "/accounts/wallet/adjustments", strings.NewReader(body))
		h.AdjustBalance(c)
		if w.Code != status {
			t.Fatalf("expected %d, got %d %s", status, w.Code, w.Body.String())
		}
		return w.Body.String()
	}
	body := `{"expected_balance":1.23,"actual_balance":0,"reason":"对账","request_id":"one"}`
	post(user+1, body, 404)
	for _, bad := range []string{"null", "0.001", "1e3", "90071992547409.92", `"1"`} {
		post(user, strings.Replace(body, ":0,", ":"+bad+",", 1), 400)
	}
	post(user, strings.Replace(body, `"actual_balance":0,`, "", 1), 400)
	post(user, strings.Replace(body, `"expected_balance":1.23,`, "", 1), 400)
	post(user, strings.Replace(body, "对账", "  ", 1), 422)
	post(user, strings.Replace(body, "1.23", "0", 1), 422)
	var envelope struct {
		Data service.AccountAdjustmentResult
	}
	if err := json.Unmarshal([]byte(post(user, body, 200)), &envelope); err != nil {
		t.Fatal(err)
	}
	got := envelope.Data
	if got.LogID == "" || got.AccountID != "wallet" || got.Difference != -1.23 || got.BalanceAfter != 0 || got.BalanceBefore != 1.23 {
		t.Fatal(got)
	}
	post(user, body, 200)
	post(user, strings.Replace(body, "one", "two", 1), 409)
	post(user, strings.Replace(body, "对账", "修改", 1), 409)
}
