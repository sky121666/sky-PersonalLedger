package handler

import (
	"encoding/json"
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/service"
)

func TestBudgetRevisionHandlerRequiresExplicitContractAndRejectsOldVersionedWrites(t *testing.T) {
	_, _, repos, owner, other := newCatalogHandlerFixture(t)
	handler := NewBudgetHandler(service.NewBudgetService(repos.Budget, repos.Transaction, repos.FamilyMember, repos.Category))
	month := time.Now().In(time.Local).Format("2006-01")
	for _, body := range []string{
		`{`, `{}`, fmt.Sprintf(`{"effective_month":%q,"amount":100,"alert_threshold":80,"is_active":true}`, month),
		fmt.Sprintf(`{"effective_month":%q,"expected_revision":0,"amount":100,"alert_threshold":80}`, month),
		fmt.Sprintf(`{"effective_month":%q,"expected_revision":-1,"amount":100,"alert_threshold":80,"is_active":true}`, month),
		fmt.Sprintf(`{"effective_month":%q,"expected_revision":0,"amount":0,"alert_threshold":80,"is_active":true}`, month),
	} {
		assertHandlerStatus(t, performBudgetHandlerRequest(handler, owner.ID, http.MethodPost, "/budgets/revisions", body), http.StatusBadRequest)
	}
	request := fmt.Sprintf(`{"effective_month":%q,"expected_revision":0,"amount":100.01,"alert_threshold":75,"is_active":true}`, month)
	first := performBudgetHandlerRequest(handler, owner.ID, http.MethodPost, "/budgets/revisions", request)
	assertHandlerStatus(t, first, http.StatusOK)
	var envelope struct {
		Data model.BudgetRevision `json:"data"`
	}
	if err := json.Unmarshal(first.Body.Bytes(), &envelope); err != nil || envelope.Data.Revision != 1 {
		t.Fatalf("revision response=%s error=%v", first.Body.String(), err)
	}
	replay := performBudgetHandlerRequest(handler, owner.ID, http.MethodPost, "/budgets/revisions", request)
	assertHandlerStatus(t, replay, http.StatusOK)
	if replay.Body.String() != first.Body.String() {
		t.Fatalf("replay changed revision: %s / %s", first.Body.String(), replay.Body.String())
	}
	conflict := performBudgetHandlerRequest(handler, owner.ID, http.MethodPost, "/budgets/revisions",
		fmt.Sprintf(`{"effective_month":%q,"expected_revision":0,"amount":101,"alert_threshold":75,"is_active":true}`, month))
	assertHandlerStatus(t, conflict, http.StatusConflict)
	var errorEnvelope struct {
		Code int `json:"code"`
	}
	if err := json.Unmarshal(conflict.Body.Bytes(), &errorEnvelope); err != nil || errorEnvelope.Code != 40916 {
		t.Fatalf("wrong CAS error: %s", conflict.Body.String())
	}
	old := performBudgetHandlerRequest(handler, owner.ID, http.MethodPut, "/budgets/total", `{"amount":900}`)
	assertHandlerStatus(t, old, http.StatusConflict)
	if err := json.Unmarshal(old.Body.Bytes(), &errorEnvelope); err != nil || errorEnvelope.Code != 40917 {
		t.Fatalf("wrong upgrade error: %s", old.Body.String())
	}
	assertHandlerStatus(t, performBudgetHandlerRequest(handler, owner.ID, http.MethodDelete, "/budgets/"+envelope.Data.BudgetID, ""), http.StatusConflict)
	assertHandlerStatus(t, performBudgetHandlerRequest(handler, other.ID, http.MethodDelete, "/budgets/"+envelope.Data.BudgetID, ""), http.StatusNotFound)
	stop := fmt.Sprintf(`{"effective_month":%q,"expected_revision":1,"amount":0,"alert_threshold":75,"is_active":false}`, month)
	assertHandlerStatus(t, performBudgetHandlerRequest(handler, owner.ID, http.MethodPost, "/budgets/revisions", stop), http.StatusOK)
	summary := performBudgetHandlerRequest(handler, owner.ID, http.MethodGet, "/budgets/summary", "")
	assertHandlerStatus(t, summary, http.StatusOK)
	var summaryEnvelope struct {
		Data map[string]any `json:"data"`
	}
	if err := json.Unmarshal(summary.Body.Bytes(), &summaryEnvelope); err != nil {
		t.Fatal(err)
	}
	if data := summaryEnvelope.Data; data["scope_basis"] != "inactive" || data["total_amount"] != nil || data["percentage"] != nil || data["daily_available"] != nil {
		t.Fatalf("inactive summary invented allowance: %s", summary.Body.String())
	}
}
