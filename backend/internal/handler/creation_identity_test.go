package handler

import (
	"encoding/json"
	"github.com/sky/personal-ledger/internal/model"
	"net/http"
	"strings"
	"testing"
)

func TestFinancialCreationRequiresRequestIdentity(t *testing.T) {
	t.Run("template", func(t *testing.T) {
		h, s, r, u := newTemplateHandlerForTest(t)
		id := createHandlerTemplate(t, s, r, u)
		w := performTemplateRequest(h, u, http.MethodPost, "/templates/"+id+"/apply", `{"amount":25,"transaction_date":"2026-11-01"}`)
		if w.Code != http.StatusBadRequest {
			t.Fatalf("status=%d want rejected unsafe request", w.Code)
		}
		var n int64
		r.Account.DB().Model(&model.Transaction{}).Count(&n)
		if n != 0 {
			t.Fatal("unsafe request mutated ledger")
		}
	})
	t.Run("lending", func(t *testing.T) {
		h, r, u := newLendingHandlerForTest(t)
		w := performLendingCreateRequest(h, u, `{"type":"lend_out","contact_name":"Synthetic","principal":25,"lend_date":"2026-11-01"}`)
		if w.Code != http.StatusBadRequest {
			t.Fatalf("status=%d want rejected unsafe request", w.Code)
		}
		var n int64
		r.Account.DB().Model(&model.Lending{}).Count(&n)
		if n != 0 {
			t.Fatal("unsafe request created lending")
		}
	})
}

func TestCreationHTTPReplaysAndRejectsChangedIntent(t *testing.T) {
	t.Run("template", func(t *testing.T) {
		h, s, r, u := newTemplateHandlerForTest(t)
		id := createHandlerTemplate(t, s, r, u)
		path := "/templates/" + id + "/apply"
		body := `{"idempotency_key":"http-retry","amount":25,"transaction_date":"2026-11-01"}`
		first := performTemplateRequest(h, u, http.MethodPost, path, body)
		second := performTemplateRequest(h, u, http.MethodPost, path, body)
		if first.Code != 201 || second.Code != 201 {
			t.Fatalf("statuses %d/%d", first.Code, second.Code)
		}
		var a, b struct {
			Data struct {
				ID string `json:"id"`
			} `json:"data"`
		}
		json.Unmarshal(first.Body.Bytes(), &a)
		json.Unmarshal(second.Body.Bytes(), &b)
		if a.Data.ID == "" || a.Data.ID != b.Data.ID {
			t.Fatal("HTTP replay changed identity")
		}
		conflict := performTemplateRequest(h, u, http.MethodPost, path, strings.Replace(body, `"amount":25`, `"amount":30`, 1))
		if conflict.Code != 409 || !strings.Contains(conflict.Body.String(), "40903") {
			t.Fatalf("conflict=%d %s", conflict.Code, conflict.Body.String())
		}
	})
	t.Run("lending", func(t *testing.T) {
		h, _, u := newLendingHandlerForTest(t)
		body := `{"idempotency_key":"http-retry","type":"borrow_in","contact_name":"Synthetic","principal":25,"lend_date":"2026-11-01"}`
		first := performLendingCreateRequest(h, u, body)
		second := performLendingCreateRequest(h, u, body)
		if first.Code != 201 || second.Code != 201 {
			t.Fatalf("statuses %d/%d", first.Code, second.Code)
		}
		var a, b struct {
			Data struct {
				ID string `json:"id"`
			} `json:"data"`
		}
		json.Unmarshal(first.Body.Bytes(), &a)
		json.Unmarshal(second.Body.Bytes(), &b)
		if a.Data.ID == "" || a.Data.ID != b.Data.ID {
			t.Fatal("HTTP replay changed identity")
		}
		conflict := performLendingCreateRequest(h, u, strings.Replace(body, `"principal":25`, `"principal":30`, 1))
		if conflict.Code != 409 || !strings.Contains(conflict.Body.String(), "40903") {
			t.Fatalf("conflict=%d %s", conflict.Code, conflict.Body.String())
		}
	})
}
