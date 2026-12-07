package service

import (
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
)

func TestBudgetIntegerRejectsLossyTotalAndRemaining(t *testing.T) {
	for _, kind := range []string{"category-subtotals", "remaining", "stored-allowance"} {
		t.Run(kind, func(t *testing.T) {
			svc, _, _, repos, owner := newBudgetTestService(t)
			account := createAccountForTest(t, repos, owner, 0)
			month := time.Now().Format("2006-01")
			budget, err := svc.SetTotalBudget(owner, SetBudgetRequest{Amount: 90071992547408})
			if err != nil {
				t.Fatal(err)
			}
			amounts := []money.Amount{0.01}
			if kind == "category-subtotals" {
				amounts = []money.Amount{90071992547408, 0.01}
			}
			if kind == "stored-allowance" {
				amounts = nil
				if err := repos.Account.DB().Exec("UPDATE budgets SET amount_cents = ? WHERE id = ?", int64(9_007_199_254_740_799), budget.ID).Error; err != nil {
					t.Fatal(err)
				}
			}
			for index, amount := range amounts {
				category := createBudgetCategoryForTest(t, repos, owner, "Boundary "+uuid.NewString())
				createBudgetRawTransaction(t, repos, model.Transaction{ID: uuid.NewString(), UserID: owner, AccountID: account, CategoryID: &category, Type: "expense", Amount: amount, Source: "manual", TransactionDate: time.Now().Add(time.Duration(index) * time.Nanosecond)})
			}
			list, err := svc.List(owner, month)
			if err == nil || list != nil {
				t.Errorf("lossy budget computation was published: %+v %v", list, err)
			}
			summary, err := svc.GetSummary(owner)
			if err == nil || summary != nil {
				t.Errorf("lossy home budget summary was published: %+v %v", summary, err)
			}
		})
	}
}
