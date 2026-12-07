package service

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
)

func TestAIReportBudgetSnapshotUsesRecordedMonthWithoutInventingEarlierAllowance(t *testing.T) {
	svc, providers, userID := newAIReportTestServices(t)
	db := providers.repo.DB()
	if err := db.AutoMigrate(&model.BudgetRevision{}); err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.Budget{
		ID: "versioned-total", UserID: userID, Amount: 100, AlertThreshold: 80, IsActive: true,
	}).Error; err != nil {
		t.Fatal(err)
	}
	for _, revision := range []model.BudgetRevision{
		{ID: "november", UserID: userID, BudgetID: "versioned-total", Revision: 1, EffectiveMonth: "2026-11", Amount: 200, AlertThreshold: 75, IsActive: true},
		{ID: "december", UserID: userID, BudgetID: "versioned-total", Revision: 2, EffectiveMonth: "2026-12", Amount: 300, AlertThreshold: 90, IsActive: true},
	} {
		if err := db.Create(&revision).Error; err != nil {
			t.Fatal(err)
		}
	}
	for _, tc := range []struct {
		month string
		total any
		basis string
	}{
		{"2026-10", nil, "unknown"},
		{"2026-11", float64(200), "recorded"},
		{"2026-12", float64(300), "recorded"},
	} {
		t.Run(tc.month, func(t *testing.T) {
			start, err := time.ParseInLocation("2006-01", tc.month, time.Local)
			if err != nil {
				t.Fatal(err)
			}
			raw, err := svc.buildSnapshotJSON(userID, start, start.AddDate(0, 1, 0).Add(-time.Nanosecond), true)
			if err != nil {
				t.Fatal(err)
			}
			var snapshot struct {
				Budget map[string]any `json:"budget"`
			}
			if err := json.Unmarshal([]byte(raw), &snapshot); err != nil {
				t.Fatal(err)
			}
			if snapshot.Budget["monthly_budget"] != tc.total || snapshot.Budget["settings_basis"] != tc.basis {
				t.Fatalf("budget = %#v; want allowance=%v basis=%s", snapshot.Budget, tc.total, tc.basis)
			}
			if tc.total == nil && (snapshot.Budget["remaining"] != nil || snapshot.Budget["used_percent"] != nil) {
				t.Fatal("unknown allowance was rendered as a known remainder or ratio")
			}
		})
	}
}

func TestAIReportBudgetKeepsEachScopeBasisAndAppliedRevision(t *testing.T) {
	svc, providers, userID := newAIReportTestServices(t)
	db := providers.repo.DB()
	if err := db.AutoMigrate(&model.BudgetRevision{}); err != nil {
		t.Fatal(err)
	}
	categoryID, memberID := "mixed-food", "mixed-member"
	for _, row := range []any{
		&model.Account{ID: "fixture-account", UserID: userID, Name: "合成现金", Type: "cash", CurrentBalance: 1000},
		&model.Category{ID: categoryID, UserID: userID, Name: "合成餐饮", Type: "expense"},
		&model.FamilyMember{ID: memberID, UserID: userID, Name: "合成成员", IsEnabled: true},
		&model.Budget{ID: "recorded-main", UserID: userID, Amount: 100, AlertThreshold: 80, IsActive: true},
		&model.Budget{ID: "legacy-category", UserID: userID, CategoryID: &categoryID, Amount: 100, AlertThreshold: 80, IsActive: true},
		&model.Budget{ID: "legacy-member", UserID: userID, MemberID: &memberID, Amount: 100, AlertThreshold: 80, IsActive: true},
		&model.Budget{ID: "recorded-member-category", UserID: userID, MemberID: &memberID, CategoryID: &categoryID, Amount: 100, AlertThreshold: 80, IsActive: true},
		&model.BudgetRevision{ID: "main-v1", UserID: userID, BudgetID: "recorded-main", Revision: 1, EffectiveMonth: "2026-10", Amount: 500, AlertThreshold: 80, IsActive: true},
		&model.BudgetRevision{ID: "member-category-v1", UserID: userID, BudgetID: "recorded-member-category", Revision: 1, EffectiveMonth: "2026-09", Amount: 200, AlertThreshold: 80, IsActive: true},
		&model.Transaction{ID: "mixed-expense", UserID: userID, AccountID: "fixture-account", CategoryID: &categoryID, MemberID: &memberID,
			Type: "expense", Amount: money.FromCents(12000), TransactionDate: time.Date(2026, 10, 12, 12, 0, 0, 0, time.Local)},
	} {
		if err := db.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}
	start := time.Date(2026, 10, 1, 0, 0, 0, 0, time.Local)
	raw, err := svc.buildSnapshotJSON(userID, start, start.AddDate(0, 1, 0).Add(-time.Nanosecond), false)
	if err != nil {
		t.Fatal(err)
	}
	var snapshot struct {
		Budget struct {
			SettingsBasis  string           `json:"settings_basis"`
			Revision       uint64           `json:"revision"`
			EffectiveMonth string           `json:"effective_month"`
			Categories     []map[string]any `json:"over_budget_categories"`
			Members        []map[string]any `json:"member_budgets"`
		} `json:"budget"`
	}
	if err := json.Unmarshal([]byte(raw), &snapshot); err != nil {
		t.Fatal(err)
	}
	if snapshot.Budget.SettingsBasis != "recorded" || snapshot.Budget.Revision != 1 || snapshot.Budget.EffectiveMonth != "2026-10" {
		t.Fatalf("main allowance lost its recorded evidence: %#v", snapshot.Budget)
	}
	if len(snapshot.Budget.Categories) != 1 || snapshot.Budget.Categories[0]["settings_basis"] != "current_settings_trial" {
		t.Fatalf("legacy category was presented as recorded: %#v", snapshot.Budget.Categories)
	}
	if len(snapshot.Budget.Members) != 2 {
		t.Fatalf("member scopes missing: %#v", snapshot.Budget.Members)
	}
	for _, item := range snapshot.Budget.Members {
		if item["category_name"] == "合成餐饮" {
			if item["settings_basis"] != "recorded" || item["revision"] != float64(1) || item["effective_month"] != "2026-09" {
				t.Fatalf("recorded member scope lost its own evidence: %#v", item)
			}
		} else if item["settings_basis"] != "current_settings_trial" {
			t.Fatalf("legacy member scope lost its trial basis: %#v", item)
		}
	}
}
