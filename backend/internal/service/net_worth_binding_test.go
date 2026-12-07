package service

import (
	"testing"

	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
)

func TestNetWorthOnlyDebtAccountsRepresentLinkedLiabilities(t *testing.T) {
	for _, item := range []struct {
		name        string
		accountType string
		unknown     bool
		represented bool
	}{
		{name: "cash is not evidence of the reminder debt", accountType: "cash"},
		{name: "an unknown reminder stays unknown when linked to cash", accountType: "cash", unknown: true},
		{name: "a credit account remains the reminder debt component", accountType: "credit", represented: true},
	} {
		t.Run(item.name, func(t *testing.T) {
			svc, db, owner := newNetWorthFixture(t)
			account := model.Account{ID: uuid.NewString(), UserID: owner, Name: "Binding fixture",
				Type: item.accountType, CurrentBalance: 300}
			if err := db.Create(&account).Error; err != nil {
				t.Fatal(err)
			}
			balance := money.Amount(300)
			reminder := model.Reminder{ID: uuid.NewString(), UserID: owner, Name: "Legacy binding",
				AccountID: &account.ID, PaymentDay: 10}
			if !item.unknown {
				reminder.CurrentBalance = &balance
			}
			if err := db.Create(&reminder).Error; err != nil {
				t.Fatal(err)
			}
			value := currentNetWorth(t, svc, owner)
			if item.represented {
				if value.AccountComponentCount != 1 || value.PendingCount != 0 ||
					value.ExtendedNetWorth == nil || *value.ExtendedNetWorth != -300 {
					t.Fatalf("valid debt account component changed: %+v", value)
				}
				return
			}
			if value.AccountComponentCount != 0 || value.PendingCount != 1 ||
				value.Coverage != "pending" || value.ExtendedNetWorth != nil {
				t.Fatalf("an asset account silently covered a debt: %+v", value)
			}
			candidate := candidateFor(t, value, reminder.ID)
			if candidate.CanInclude {
				t.Fatal("an incompatible legacy binding allowed direct inclusion")
			}
			if item.unknown && candidate.Amount != nil {
				t.Fatal("an unknown reminder principal was inferred")
			}
			var stored model.Reminder
			if err := db.First(&stored, "id = ?", reminder.ID).Error; err != nil {
				t.Fatal(err)
			}
			if stored.AccountID == nil || *stored.AccountID != account.ID ||
				(stored.CurrentBalance == nil) != item.unknown {
				t.Fatal("reading net worth changed the historical binding or principal")
			}
			if !item.unknown && *stored.CurrentBalance != balance {
				t.Fatal("reading net worth changed the historical principal balance")
			}
		})
	}
}
