package handler

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

func TestAccountCreationHandlerReplaysAndRejectsConflict(t *testing.T) {
	h, _, owner := newAccountHandlerForTest(t)
	payload := `{"idempotency_key":"handler-account-retry","name":"Wallet","type":"cash","initial_balance":125}`
	first := performAccountCRUDRequest(h, owner, http.MethodPost, "/accounts", payload)
	second := performAccountCRUDRequest(h, owner, http.MethodPost, "/accounts", payload)
	var a, b struct {
		Data struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if err := json.Unmarshal(first.Body.Bytes(), &a); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(second.Body.Bytes(), &b); err != nil {
		t.Fatal(err)
	}
	if first.Code != http.StatusCreated || second.Code != http.StatusCreated || a.Data.ID == "" || a.Data.ID != b.Data.ID {
		t.Errorf("replay returned status/id %d/%s -> %d/%s", first.Code, a.Data.ID, second.Code, b.Data.ID)
	}
	conflict := performAccountCRUDRequest(h, owner, http.MethodPost, "/accounts",
		`{"idempotency_key":"handler-account-retry","name":"Wallet","type":"cash","initial_balance":200}`)
	if conflict.Code != http.StatusConflict {
		t.Errorf("changed payload status = %d, want 409; body=%s", conflict.Code, conflict.Body.String())
	}
	var failure struct {
		Code int `json:"code"`
	}
	if err := json.Unmarshal(conflict.Body.Bytes(), &failure); err != nil || failure.Code != 40903 {
		t.Fatalf("conflict response = %s, decode=%v", conflict.Body.String(), err)
	}
}

func TestAccountCreationHandlerCompatibilityAndDeletedResult(t *testing.T) {
	h, _, owner := newAccountHandlerForTest(t)
	for range 2 {
		response := performAccountCRUDRequest(h, owner, http.MethodPost, "/accounts", `{"name":"Legacy","type":"cash"}`)
		if response.Code != http.StatusCreated {
			t.Fatalf("legacy create = %d %s", response.Code, response.Body.String())
		}
	}
	oversized := performAccountCRUDRequest(h, owner, http.MethodPost, "/accounts",
		`{"name":"Invalid","type":"cash","idempotency_key":"`+strings.Repeat("x", 129)+`"}`)
	if oversized.Code != http.StatusBadRequest {
		t.Fatalf("oversized key response = %d %s", oversized.Code, oversized.Body.String())
	}
	payload := `{"name":"Delete me","type":"cash","idempotency_key":"deleted-account"}`
	created := performAccountCRUDRequest(h, owner, http.MethodPost, "/accounts", payload)
	var envelope struct {
		Data struct {
			ID string `json:"id"`
		} `json:"data"`
		Code int `json:"code"`
	}
	if err := json.Unmarshal(created.Body.Bytes(), &envelope); err != nil || envelope.Data.ID == "" {
		t.Fatalf("create response = %s decode=%v", created.Body.String(), err)
	}
	deleted := performAccountCRUDRequest(h, owner, http.MethodDelete, "/accounts/"+envelope.Data.ID, "")
	if deleted.Code != http.StatusOK {
		t.Fatalf("delete response = %d %s", deleted.Code, deleted.Body.String())
	}
	replayed := performAccountCRUDRequest(h, owner, http.MethodPost, "/accounts", payload)
	if err := json.Unmarshal(replayed.Body.Bytes(), &envelope); err != nil || replayed.Code != http.StatusConflict || envelope.Code != 40913 {
		t.Fatalf("deleted replay = %d %s decode=%v", replayed.Code, replayed.Body.String(), err)
	}
}
