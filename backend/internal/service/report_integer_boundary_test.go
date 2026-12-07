package service

import (
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
)

func TestYearlyReportIntegerRejectsLossySavings(t *testing.T) {
	svc, repos, owner := newExportTestService(t)
	account := createAccountForTest(t, repos, owner, 0)
	for _, entry := range []struct {
		kind   string
		amount money.Amount
	}{{"income", 90071992547408}, {"expense", 0.01}} {
		if err := repos.Transaction.Create(&model.Transaction{
			ID: uuid.NewString(), UserID: owner, AccountID: account, Type: entry.kind,
			Amount: entry.amount, TransactionDate: time.Date(2026, time.May, 12, 12, 0, 0, 0, time.Local),
		}); err != nil {
			t.Fatal(err)
		}
	}
	report, err := svc.GetYearlyReport(owner, 2026)
	if err == nil || report != nil {
		t.Fatalf("annual report published rounded net savings: %+v %v", report, err)
	}
}

func TestAIReportIntegerRejectsLossyCashflowAndBudget(t *testing.T) {
	for _, budgetOnly := range []bool{false, true} {
		t.Run(map[bool]string{false: "cashflow", true: "allowance"}[budgetOnly], func(t *testing.T) {
			svc, providers, owner := newAIReportTestServices(t)
			db := providers.repo.DB()
			account := model.Account{ID: uuid.NewString(), UserID: owner, Name: "Snapshot only", Type: "cash"}
			if err := db.Create(&account).Error; err != nil {
				t.Fatal(err)
			}
			start := time.Date(2026, time.May, 1, 0, 0, 0, 0, time.Local)
			if budgetOnly {
				if err := db.Create(&model.Budget{ID: uuid.NewString(), UserID: owner, Amount: 90071992547408, IsActive: true}).Error; err != nil {
					t.Fatal(err)
				}
			} else {
				incomeAccount := model.Account{ID: uuid.NewString(), UserID: owner, Name: "Income only", Type: "cash"}
				if err := db.Create(&incomeAccount).Error; err != nil {
					t.Fatal(err)
				}
				if err := db.Create(&model.Transaction{ID: uuid.NewString(), UserID: owner, AccountID: incomeAccount.ID, Type: "income", Amount: 90071992547408, TransactionDate: start}).Error; err != nil {
					t.Fatal(err)
				}
			}
			if err := db.Create(&model.Transaction{ID: uuid.NewString(), UserID: owner, AccountID: account.ID, Type: "expense", Amount: 0.01, TransactionDate: start}).Error; err != nil {
				t.Fatal(err)
			}
			raw, err := svc.buildSnapshotJSON(owner, start, start.AddDate(0, 1, 0).Add(-time.Nanosecond), true)
			if err == nil || raw != "" {
				t.Fatalf("AI snapshot published a rounded financial fact: %s %v", raw, err)
			}
		})
	}
}
