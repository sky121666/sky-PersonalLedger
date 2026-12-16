package service

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
	"github.com/sky/personal-ledger/internal/repository"
)

func newBudgetAlertFixture(t *testing.T) (*BudgetService, *repository.Repositories, uint, string) {
	t.Helper()
	svc, _, _, repos, userID := newBudgetTestService(t)
	return svc, repos, userID, createAccountForTest(t, repos, userID, 0)
}

func addBudgetAlertCategory(t *testing.T, svc *BudgetService, repos *repository.Repositories, userID uint, account, name string, amountCents int64, threshold int, spentCents int64) *model.Budget {
	t.Helper()
	categoryID := createBudgetCategoryForTest(t, repos, userID, name)
	budget, err := svc.SetCategoryBudget(userID, SetBudgetRequest{
		CategoryID:     &categoryID,
		Amount:         money.FromCents(amountCents),
		AlertThreshold: threshold,
	})
	if err != nil {
		t.Fatal(err)
	}
	if spentCents > 0 {
		createBudgetRawTransaction(t, repos, model.Transaction{
			ID:              "alert-tx-" + uuid.NewString(),
			UserID:          userID,
			AccountID:       account,
			CategoryID:      &categoryID,
			Type:            "expense",
			Amount:          money.FromCents(spentCents),
			TransactionDate: time.Now(),
			Source:          "manual",
		})
	}
	return budget
}

func TestBudgetSummaryAlertStatusByExactAmount(t *testing.T) {
	cases := []struct {
		name          string
		amountCents   int64
		threshold     int
		spentCents    int64
		wantLen       int
		wantStatus    string
		wantOverCents int64
		wantPct       int
	}{
		{"over one cent", 1000, 80, 1001, 1, budgetAlertOver, 1, 0},
		{"over half", 1000, 80, 1500, 1, budgetAlertOver, 500, 50},
		{"exactly exhausted", 1000, 80, 1000, 1, budgetAlertExhausted, 0, 0},
		{"near at threshold", 1000, 80, 800, 1, budgetAlertNear, 0, 0},
		{"near just below threshold", 1000, 80, 799, 0, "", 0, 0},
		{"near cent precision reached", 3, 50, 2, 1, budgetAlertNear, 0, 0},
		{"near cent precision not reached", 3, 50, 1, 0, "", 0, 0},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			svc, repos, userID, account := newBudgetAlertFixture(t)
			name := "分类"
			addBudgetAlertCategory(t, svc, repos, userID, account, name, tc.amountCents, tc.threshold, tc.spentCents)

			summary, err := svc.GetSummary(userID)
			if err != nil {
				t.Fatal(err)
			}
			if len(summary.OverBudgetCategories) != tc.wantLen {
				t.Fatalf("alerts = %#v, want %d", summary.OverBudgetCategories, tc.wantLen)
			}
			if tc.wantLen == 0 {
				return
			}
			got := summary.OverBudgetCategories[0]
			if got.Name != name || got.Status != tc.wantStatus || got.Percentage != tc.wantPct {
				t.Fatalf("alert = %#v, want name %q status %q percentage %d", got, name, tc.wantStatus, tc.wantPct)
			}
			if got.OverAmount != money.FromCents(tc.wantOverCents) {
				t.Fatalf("over_amount = %v, want %v", got.OverAmount, money.FromCents(tc.wantOverCents))
			}

			data, err := json.Marshal(summary)
			if err != nil {
				t.Fatal(err)
			}
			var row map[string]any
			if err := json.Unmarshal(data, &row); err != nil {
				t.Fatal(err)
			}
			items, ok := row["over_budget_categories"].([]any)
			if !ok || len(items) != 1 {
				t.Fatalf("wire over_budget_categories = %#v", row["over_budget_categories"])
			}
			item := items[0].(map[string]any)
			if item["status"] != tc.wantStatus || item["over_amount"] != float64(tc.wantOverCents)/100 {
				t.Fatalf("wire alert = %#v, want status %q over_amount %v", item, tc.wantStatus, float64(tc.wantOverCents)/100)
			}
		})
	}
}

func TestBudgetSummaryAlertOrderingAndLimit(t *testing.T) {
	t.Run("over first and by over amount descending", func(t *testing.T) {
		svc, repos, userID, account := newBudgetAlertFixture(t)
		addBudgetAlertCategory(t, svc, repos, userID, account, "over-small", 1000, 80, 1001)
		addBudgetAlertCategory(t, svc, repos, userID, account, "exhausted", 1000, 80, 1000)
		addBudgetAlertCategory(t, svc, repos, userID, account, "over-big", 1000, 80, 1500)
		addBudgetAlertCategory(t, svc, repos, userID, account, "near", 1000, 80, 950)

		summary, err := svc.GetSummary(userID)
		if err != nil {
			t.Fatal(err)
		}
		if len(summary.OverBudgetCategories) != 2 ||
			summary.OverBudgetCategories[0].Name != "over-big" ||
			summary.OverBudgetCategories[1].Name != "over-small" {
			t.Fatalf("alerts = %#v, want [over-big over-small]", summary.OverBudgetCategories)
		}
	})

	t.Run("exhausted before near and near by usage percentage descending", func(t *testing.T) {
		svc, repos, userID, account := newBudgetAlertFixture(t)
		addBudgetAlertCategory(t, svc, repos, userID, account, "near-low", 10000, 80, 8500)
		addBudgetAlertCategory(t, svc, repos, userID, account, "exhausted", 1000, 80, 1000)
		addBudgetAlertCategory(t, svc, repos, userID, account, "near-high", 1000, 80, 950)

		summary, err := svc.GetSummary(userID)
		if err != nil {
			t.Fatal(err)
		}
		if len(summary.OverBudgetCategories) != 2 ||
			summary.OverBudgetCategories[0].Name != "exhausted" ||
			summary.OverBudgetCategories[1].Name != "near-high" {
			t.Fatalf("alerts = %#v, want [exhausted near-high]", summary.OverBudgetCategories)
		}
	})

	t.Run("stable for equal over amounts", func(t *testing.T) {
		svc, repos, userID, account := newBudgetAlertFixture(t)
		addBudgetAlertCategory(t, svc, repos, userID, account, "over-a", 1000, 80, 1100)
		addBudgetAlertCategory(t, svc, repos, userID, account, "over-b", 1000, 80, 1100)

		list, err := svc.List(userID, time.Now().Format("2006-01"))
		if err != nil {
			t.Fatal(err)
		}
		var want []string
		for _, item := range list.CategoryBudgets {
			if item.allowanceKnown() && item.Spent > item.Amount {
				want = append(want, item.CategoryName)
			}
		}
		if len(want) > 2 {
			want = want[:2]
		}
		summary, err := svc.GetSummary(userID)
		if err != nil {
			t.Fatal(err)
		}
		if len(summary.OverBudgetCategories) != len(want) {
			t.Fatalf("alerts = %#v, want %v", summary.OverBudgetCategories, want)
		}
		for i, item := range summary.OverBudgetCategories {
			if item.Name != want[i] {
				t.Fatalf("alert[%d] = %q, want %q (stable resolution order)", i, item.Name, want[i])
			}
		}
	})

	t.Run("skip unknown and inactive allowances", func(t *testing.T) {
		svc, repos, userID, account := newBudgetAlertFixture(t)
		addBudgetAlertCategory(t, svc, repos, userID, account, "near", 1000, 80, 850)
		inactiveBudget := addBudgetAlertCategory(t, svc, repos, userID, account, "inactive", 1000, 80, 2000)
		unknownBudget := addBudgetAlertCategory(t, svc, repos, userID, account, "unknown", 1000, 80, 2000)

		db := repos.Account.DB()
		month := time.Now().Format("2006-01")
		if err := db.Create(&model.BudgetRevision{
			ID: uuid.NewString(), UserID: userID, BudgetID: inactiveBudget.ID, Revision: 1,
			EffectiveMonth: month, Amount: money.FromCents(1000), AlertThreshold: 80, IsActive: false,
		}).Error; err != nil {
			t.Fatal(err)
		}
		if err := db.Create(&model.BudgetRevision{
			ID: uuid.NewString(), UserID: userID, BudgetID: unknownBudget.ID, Revision: 1,
			EffectiveMonth: time.Now().AddDate(0, 1, 0).Format("2006-01"), Amount: money.FromCents(1000), AlertThreshold: 80, IsActive: true,
		}).Error; err != nil {
			t.Fatal(err)
		}

		summary, err := svc.GetSummary(userID)
		if err != nil {
			t.Fatal(err)
		}
		if len(summary.OverBudgetCategories) != 1 || summary.OverBudgetCategories[0].Name != "near" {
			t.Fatalf("alerts = %#v, want only [near]", summary.OverBudgetCategories)
		}
	})
}

func TestBudgetSummaryAlertThresholdUsesEffectiveTotalBudget(t *testing.T) {
	wireThreshold := func(t *testing.T, summary *BudgetSummary) (any, bool) {
		t.Helper()
		data, err := json.Marshal(summary)
		if err != nil {
			t.Fatal(err)
		}
		var row map[string]any
		if err := json.Unmarshal(data, &row); err != nil {
			t.Fatal(err)
		}
		value, ok := row["alert_threshold"]
		return value, ok
	}

	t.Run("effective total budget", func(t *testing.T) {
		svc, _, _, _, userID := newBudgetTestService(t)
		if _, err := svc.SetTotalBudget(userID, SetBudgetRequest{Amount: 1000, AlertThreshold: 75}); err != nil {
			t.Fatal(err)
		}
		summary, err := svc.GetSummary(userID)
		if err != nil {
			t.Fatal(err)
		}
		if summary.AlertThreshold != 75 {
			t.Fatalf("alert_threshold = %d, want 75", summary.AlertThreshold)
		}
		if value, ok := wireThreshold(t, summary); !ok || value != float64(75) {
			t.Fatalf("wire alert_threshold = %v, %v; want 75", value, ok)
		}
	})

	t.Run("applied revision overrides threshold", func(t *testing.T) {
		svc, _, db, userID := budgetRevisionFixture(t)
		total, err := svc.SetTotalBudget(userID, SetBudgetRequest{Amount: 1000, AlertThreshold: 80})
		if err != nil {
			t.Fatal(err)
		}
		if err := db.Create(&model.BudgetRevision{
			ID: uuid.NewString(), UserID: userID, BudgetID: total.ID, Revision: 1,
			EffectiveMonth: time.Now().Format("2006-01"), Amount: money.FromCents(1000), AlertThreshold: 90, IsActive: true,
		}).Error; err != nil {
			t.Fatal(err)
		}
		summary, err := svc.GetSummary(userID)
		if err != nil {
			t.Fatal(err)
		}
		if summary.AlertThreshold != 90 {
			t.Fatalf("alert_threshold = %d, want effective 90", summary.AlertThreshold)
		}
	})

	t.Run("no effective total budget omits threshold", func(t *testing.T) {
		svc, _, _, _, userID := newBudgetTestService(t)
		summary, err := svc.GetSummary(userID)
		if err != nil {
			t.Fatal(err)
		}
		if summary.AlertThreshold != 0 {
			t.Fatalf("alert_threshold = %d, want 0", summary.AlertThreshold)
		}
		if value, ok := wireThreshold(t, summary); ok {
			t.Fatalf("wire alert_threshold = %v, want omitted", value)
		}
	})

	t.Run("inactive total budget omits threshold", func(t *testing.T) {
		svc, _, db, userID := budgetRevisionFixture(t)
		total, err := svc.SetTotalBudget(userID, SetBudgetRequest{Amount: 1000, AlertThreshold: 80})
		if err != nil {
			t.Fatal(err)
		}
		if err := db.Create(&model.BudgetRevision{
			ID: uuid.NewString(), UserID: userID, BudgetID: total.ID, Revision: 1,
			EffectiveMonth: time.Now().Format("2006-01"), Amount: money.FromCents(1000), AlertThreshold: 80, IsActive: false,
		}).Error; err != nil {
			t.Fatal(err)
		}
		summary, err := svc.GetSummary(userID)
		if err != nil {
			t.Fatal(err)
		}
		if value, ok := wireThreshold(t, summary); ok {
			t.Fatalf("wire alert_threshold = %v, want omitted for inactive total", value)
		}
	})
}
