package handler

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/service"
)

func TestRecurringHTTPContract(t *testing.T) {
	h, repos, user := newTransactionHandlerForTest(t)
	account := createTransactionHandlerAccount(t, repos, user)
	router := gin.New()
	router.Use(func(c *gin.Context) { c.Set("userID", user) })
	router.GET("/recurring", h.ListRecurring)
	router.POST("/recurring", h.CreateRecurring)
	router.POST("/recurring/:id/act", h.ActRecurring)
	call := func(path, body string, status int) string {
		t.Helper()
		method := "POST"
		if body == "" {
			method = "GET"
		}
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest(method, path, strings.NewReader(body)))
		assertHandlerStatus(t, rec, status)
		return rec.Body.String()
	}
	body := `{"name":"午饭","account_id":"` + account + `","amount":12.34,"type":"expense","start_date":"2020-02-29","frequency":"yearly","request_id":"` + uuid.NewString() + `"}`
	for _, bad := range []string{"12.345", "1e1", "0", "-1", `"12.34"`} {
		call("/recurring", strings.Replace(body, "12.34", bad, 1), 400)
	}
	data := call("/recurring", body, 201)
	var result struct {
		Data service.RecurringRule `json:"data"`
	}
	if err := json.Unmarshal([]byte(data), &result); err != nil || !result.Data.Due || result.Data.Amount != 12.34 || result.Data.Revision == "" {
		t.Fatal(data, err)
	}
	if list := call("/recurring", "", 200); !strings.Contains(list, result.Data.ID) || !strings.Contains(list, `"today"`) {
		t.Fatal(list)
	}
	path := "/recurring/" + result.Data.ID + "/act"
	act := `{"action":"confirm","expected_revision":"` + result.Data.Revision + `"}`
	if got := call(path, act, 200); !strings.Contains(got, `"next_date":"2021-02-28"`) {
		t.Fatal(got)
	}
	call(path, act, 409)
}
