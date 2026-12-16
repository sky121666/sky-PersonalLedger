package handler

import (
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/sky/personal-ledger/internal/service"
)

func TestTransactionBatchUpdateHTTP(t *testing.T) {
	h, repos, user := newTransactionHandlerForTest(t)
	account := createTransactionHandlerAccount(t, repos, user)
	tx, err := h.service.Create(user, service.CreateTransactionRequest{AccountID: account, Type: "income", Amount: 2.13, TransactionDate: "2026-03-01", Tags: `["old"]`})
	if err != nil {
		t.Fatal(err)
	}
	item := fmt.Sprintf(`{"id":%q,"expected_revision":%q}`, tx.ID, service.TransactionEditVersion(tx))
	body := `{"items":[` + item + `],"tags":[]}`
	check := func(uid uint, b string, status int) string {
		t.Helper()
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Set("userID", uid)
		c.Request = httptest.NewRequest("POST", "/transactions/batch-update", strings.NewReader(b))
		h.BatchUpdate(c)
		if w.Code != status {
			t.Fatalf("status %d want %d: %s", w.Code, status, w.Body.String())
		}
		return w.Body.String()
	}
	check(0, body, 401)
	check(user+1, body, 404)
	check(user, `{"items":[{"id":"a"}],"tags":[]}`, 428)
	for _, bad := range []string{
		body + "{}", `{"items":[],"tags":[]}`, `{"items":[` + item + "," + item + `],"tags":[]}`,
		`{"items":[` + strings.Repeat(item+",", 100) + item + `],"tags":[]}`,
		strings.Replace(item, "}", "", 1),
		strings.Replace(body, `"id":`, `"id":"a","id":`, 1),
		strings.Replace(body, `"id":`, `"amount":1,"id":`, 1),
	} {
		check(user, bad, 400)
	}
	for _, op := range []string{`"tags":null`, `"tags":[null]`, `"tags":[],"account_id":null`, `"tags":[],"tags":[]`, `"account_id":" "`, `"category_id":""`, `"account_id":"a","tags":[]`, `"tags":["a","a"]`, `"user_id":1`, `"tags":["missing"]`} {
		check(user, `{"items":[`+item+`],`+op+"}", 400)
	}
	check(user, `{"items":[`+item+`]}`, 400)
	if got := check(user, body, 200); !strings.Contains(got, `"updated":1`) {
		t.Fatal(got)
	}
	check(user, body, 409)
}
