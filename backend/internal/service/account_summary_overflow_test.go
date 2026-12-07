package service

import (
	"testing"

	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
)

func TestAccountSummaryRejectsSubtotalOverflow(t *testing.T) {
	for _, item := range []struct {
		name    string
		kind    string
		amounts []money.Amount
	}{
		{"assets_at_last_account", "cash", []money.Amount{60_000_000_000_000, 60_000_000_000_000}},
		{"assets_before_later_account", "cash", []money.Amount{60_000_000_000_000, 60_000_000_000_000, 10}},
		{"liabilities_at_last_account", "credit", []money.Amount{60_000_000_000_000, 60_000_000_000_000}},
		{"liabilities_before_later_account", "credit", []money.Amount{60_000_000_000_000, 60_000_000_000_000, 10}},
		{"overpayments_before_later_account", "credit", []money.Amount{-60_000_000_000_000, -60_000_000_000_000, -10}},
		{"negative_assets_before_later_account", "bank_card", []money.Amount{-60_000_000_000_000, -60_000_000_000_000, -10}},
	} {
		t.Run(item.name, func(t *testing.T) {
			_, repos, owner := newTransactionTestService(t)
			var accounts []model.Account
			for index, amount := range item.amounts {
				accounts = append(accounts, model.Account{
					ID: uuid.NewString(), UserID: owner, Name: "Summary boundary fixture",
					Type: item.kind, CurrentBalance: amount, SortOrder: index,
				})
			}
			if err := repos.Account.CreateBatch(accounts); err != nil {
				t.Fatal(err)
			}
			summary, err := NewAccountService(repos.Account).GetSummary(owner)
			if err == nil || summary != nil {
				t.Fatalf("overflow must return an error without a partial summary: summary=%+v err=%v", summary, err)
			}
		})
	}
}

func TestAccountSummaryRejectsOverflowEvenWhenNetWouldCancel(t *testing.T) {
	_, repos, owner := newTransactionTestService(t)
	for index, kind := range []string{"cash", "cash", "credit", "credit"} {
		if err := repos.Account.Create(&model.Account{
			ID: uuid.NewString(), UserID: owner, Name: "Cancelling boundary fixture",
			Type: kind, CurrentBalance: 60_000_000_000_000, SortOrder: index,
		}); err != nil {
			t.Fatal(err)
		}
	}
	summary, err := NewAccountService(repos.Account).GetSummary(owner)
	if err == nil || summary != nil {
		t.Fatalf("overflowed subtotals must not be cancelled into a valid net: summary=%+v err=%v", summary, err)
	}
}

func TestAccountSummaryKeepsValidLargeTotalsAndExistingScope(t *testing.T) {
	_, repos, owner := newTransactionTestService(t)
	other := model.User{Username: "other-summary-owner", PasswordHash: "synthetic"}
	if err := repos.User.Create(&other); err != nil {
		t.Fatal(err)
	}
	accounts := []model.Account{
		{ID: uuid.NewString(), UserID: owner, Name: "Large asset", Type: "cash", CurrentBalance: 60_000_000_000_000},
		{ID: uuid.NewString(), UserID: owner, Name: "Archived asset", Type: "bank_card", CurrentBalance: 30_000_000_000_000, IsArchived: true},
		{ID: uuid.NewString(), UserID: owner, Name: "Large debt", Type: "credit", CurrentBalance: 80_000_000_000_000},
		{ID: uuid.NewString(), UserID: owner, Name: "Archived debt", Type: "loan", CurrentBalance: 10_000_000_000_000, IsArchived: true},
		{ID: uuid.NewString(), UserID: other.ID, Name: "Other owner", Type: "cash", CurrentBalance: 90_000_000_000_000},
		{ID: uuid.NewString(), UserID: owner, Name: "Deleted asset", Type: "cash", CurrentBalance: 90_000_000_000_000},
	}
	if err := repos.Account.CreateBatch(accounts); err != nil {
		t.Fatal(err)
	}
	if err := repos.Account.DB().Delete(&accounts[len(accounts)-1]).Error; err != nil {
		t.Fatal(err)
	}
	summary, err := NewAccountService(repos.Account).GetSummary(owner)
	if err != nil || summary == nil {
		t.Fatalf("valid large totals rejected: summary=%+v err=%v", summary, err)
	}
	if summary.TotalAssets != 90_000_000_000_000 || summary.TotalLiabilities != 90_000_000_000_000 || summary.NetAssets != 0 {
		t.Fatalf("valid totals or historical scope changed: %+v", summary)
	}
}
