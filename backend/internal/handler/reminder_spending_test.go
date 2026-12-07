package handler

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/service"
)

func TestReminderSpendingHandlerValidatesDefaultAndReturnsIt(t *testing.T) {
	_, _, repos, owner, _ := newCatalogHandlerFixture(t)
	handler := NewReminderHandler(service.NewReminderService(repos.Reminder, repos.Account, repos.Transaction, repos.Category, nil))
	invalid := performReminderHandlerRequest(handler, owner.ID, http.MethodPost, "/reminders",
		`{"name":"Invalid default","payment_day":15,"principal_spending_mode":"guess"}`)
	assertHandlerStatus(t, invalid, http.StatusBadRequest)
	created := performReminderHandlerRequest(handler, owner.ID, http.MethodPost, "/reminders",
		`{"name":"Explicit default","payment_day":15,"principal_spending_mode":"repayment"}`)
	assertHandlerStatus(t, created, http.StatusCreated)
	var envelope struct {
		Data struct {
			ID                    string `json:"id"`
			PrincipalSpendingMode string `json:"principal_spending_mode"`
		} `json:"data"`
	}
	if err := json.Unmarshal(created.Body.Bytes(), &envelope); err != nil || envelope.Data.PrincipalSpendingMode != "repayment" {
		t.Fatalf("default not returned: %s err=%v", created.Body.String(), err)
	}
	target := "/reminders/" + envelope.Data.ID
	updated := performReminderHandlerRequest(handler, owner.ID, http.MethodPut, target, `{"principal_spending_mode":"on_payment"}`)
	assertHandlerStatus(t, updated, http.StatusOK)
	if !strings.Contains(updated.Body.String(), `"principal_spending_mode":"on_payment"`) {
		t.Fatalf("updated default not returned: %s", updated.Body.String())
	}
	assertHandlerStatus(t, performReminderHandlerRequest(handler, owner.ID, http.MethodPut, target,
		`{"principal_spending_mode":"guess"}`), http.StatusUnprocessableEntity)
}

func TestReminderSpendingHandlerRejectsUnreceiptedAndInvalidPolicies(t *testing.T) {
	for _, tc := range []struct{ name, body string }{
		{"no_source", `{"amount":100,"spending_policy_version":1,"principal_spending_mode":"repayment"}`},
		{"unknown_version", `{"amount":100,"spending_policy_version":9}`},
		{"legacy_with_mode", `{"amount":100,"principal_spending_mode":"repayment"}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, repos, userID := newTransactionHandlerForTest(t)
			svc := service.NewReminderService(repos.Reminder, repos.Account, repos.Transaction, repos.Category, nil)
			handler := NewReminderHandler(svc)
			reminder, err := svc.Create(userID, service.CreateReminderRequest{Name: "Synthetic", PaymentDay: 15})
			if err != nil {
				t.Fatal(err)
			}
			res := performReminderHandlerRequest(handler, userID, http.MethodPost, "/reminders/"+reminder.ID+"/payment", tc.body)
			assertHandlerStatus(t, res, http.StatusBadRequest)
			if tc.name == "no_source" && !strings.Contains(res.Body.String(), "付款账户") {
				t.Fatalf("missing account has no user action: %s", res.Body.String())
			}
			got, err := svc.GetByID(reminder.ID, userID)
			if err != nil || got.TotalPaid != 0 {
				t.Fatalf("invalid HTTP payment mutated state: %+v %v", got, err)
			}
		})
	}
}

func TestReminderSpendingHandlerPaymentPreservesExplicitDeclaration(t *testing.T) {
	_, repos, userID := newTransactionHandlerForTest(t)
	svc := service.NewReminderService(repos.Reminder, repos.Account, repos.Transaction, repos.Category, nil)
	handler := NewReminderHandler(svc)
	account := model.Account{ID: uuid.NewString(), UserID: userID, Type: "cash", Name: "Synthetic cash", CurrentBalance: 10000}
	if err := repos.Account.Create(&account); err != nil {
		t.Fatal(err)
	}
	reminder, err := svc.Create(userID, service.CreateReminderRequest{Name: "Synthetic", PaymentDay: 15})
	if err != nil {
		t.Fatal(err)
	}
	body := fmt.Sprintf(`{"amount":1020,"principal_amount":1000,"interest_amount":20,"account_id":%q,
		"spending_policy_version":1,"principal_spending_mode":"repayment","interest_spending_mode":"already_recorded"}`, account.ID)
	res := performReminderHandlerRequest(handler, userID, http.MethodPost, "/reminders/"+reminder.ID+"/payment", body)
	assertHandlerStatus(t, res, http.StatusOK)
	var tx model.Transaction
	if err := repos.Transaction.DB().Where("reminder_id = ?", reminder.ID).First(&tx).Error; err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(tx)
	if err != nil {
		t.Fatal(err)
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &fields); err != nil {
		t.Fatal(err)
	}
	if string(fields["spending_amount"]) != "0.00" || string(fields["interest_spending_mode"]) != `"already_recorded"` || tx.Amount != 1020 {
		t.Fatalf("explicit declaration or zero spending lost: %s", raw)
	}
}
