package service

import (
	"encoding/json"
	"errors"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/sky/personal-ledger/internal/database"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
	"github.com/sky/personal-ledger/internal/repository"
	"gorm.io/gorm"
)

func budgetRevisionFixture(t *testing.T) (*BudgetService, *repository.Repositories, *gorm.DB, uint) {
	t.Helper()
	db, err := database.Init(filepath.Join(t.TempDir(), "budget-revisions.db"))
	if err != nil {
		t.Fatal(err)
	}
	repos := repository.NewRepositories(db)
	user := &model.User{Username: "budget-revision-owner", PasswordHash: "fixture"}
	if err := repos.User.Create(user); err != nil {
		t.Fatal(err)
	}
	return NewBudgetService(repos.Budget, repos.Transaction, repos.FamilyMember, repos.Category), repos, db, user.ID
}

func budgetResponseJSON(t *testing.T, result *BudgetListResponse) map[string]any {
	t.Helper()
	data, err := json.Marshal(result)
	if err != nil {
		t.Fatal(err)
	}
	var decoded map[string]any
	if err := json.Unmarshal(data, &decoded); err != nil {
		t.Fatal(err)
	}
	return decoded
}

func TestBudgetRevisionReadSeparatesLegacyTrialFromRecordedHistory(t *testing.T) {
	svc, repos, db, userID := budgetRevisionFixture(t)
	anchor := &model.Budget{ID: "revision-total", UserID: userID, Amount: money.FromCents(10000), AlertThreshold: 80}
	if err := repos.Budget.Create(anchor); err != nil {
		t.Fatal(err)
	}
	legacy, err := svc.List(userID, "2026-10")
	if err != nil {
		t.Fatal(err)
	}
	decoded := budgetResponseJSON(t, legacy)
	metadata, ok := decoded["metadata"].(map[string]any)
	if !ok || metadata["contract_version"] != float64(1) {
		t.Errorf("missing explicit budget contract metadata: %#v", decoded)
	}
	if decoded["total_budget"].(map[string]any)["scope_basis"] != "current_settings_trial" {
		t.Errorf("unversioned allowance must be identified as a current-settings trial: %#v", decoded)
	}
	if err := db.Exec(`INSERT INTO budget_revisions
		(id,user_id,budget_id,revision,effective_month,amount_cents,alert_threshold,is_active,created_at)
		VALUES (?, ?, ?, 1, '2026-11', 20000, 75, 1, ?)`,
		"revision-one", userID, anchor.ID, time.Now()).Error; err != nil {
		t.Fatal(err)
	}
	prior, err := svc.List(userID, "2026-10")
	if err != nil {
		t.Fatal(err)
	}
	item := budgetResponseJSON(t, prior)["total_budget"].(map[string]any)
	if item["scope_basis"] != "unknown" || item["amount"] != nil || item["remaining"] != nil || item["percentage"] != nil {
		t.Errorf("pre-version month must remain unknown, never zero or the current allowance: %#v", item)
	}
	recorded, err := svc.List(userID, "2026-12")
	if err != nil {
		t.Fatal(err)
	}
	item = budgetResponseJSON(t, recorded)["total_budget"].(map[string]any)
	if item["amount"] != float64(200) || item["scope_basis"] != "recorded" {
		t.Errorf("future month must inherit its latest effective recorded allowance: %#v", item)
	}
}

func budgetRevisionRequest(month string, expected uint64, amount money.Amount, active bool) SetBudgetRevisionRequest {
	return SetBudgetRevisionRequest{
		EffectiveMonth: month, ExpectedRevision: &expected, Amount: amount,
		AlertThreshold: 80, IsActive: &active,
	}
}

func TestBudgetRevisionFirstNextMonthPreservesOnlyAnExistingLegacyTrial(t *testing.T) {
	for _, legacy := range []bool{true, false} {
		name := "new-scope"
		if legacy {
			name = "existing-legacy-scope"
		}
		t.Run(name, func(t *testing.T) {
			svc, repos, _, userID := budgetRevisionFixture(t)
			if legacy {
				if _, err := svc.SetTotalBudget(userID, SetBudgetRequest{Amount: 100, AlertThreshold: 75}); err != nil {
					t.Fatal(err)
				}
			}
			now := time.Now().In(time.Local)
			current := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.Local)
			revision, err := svc.SetRevision(userID, budgetRevisionRequest(current.AddDate(0, 1, 0).Format("2006-01"), 0, 200, true))
			if err != nil {
				t.Fatal(err)
			}
			expectedTrial := ""
			if legacy {
				expectedTrial = current.Format("2006-01")
			}
			if revision.LegacyTrialMonth != expectedTrial {
				t.Fatalf("explicit legacy marker=%q want=%q", revision.LegacyTrialMonth, expectedTrial)
			}
			list, err := svc.List(userID, current.Format("2006-01"))
			if err != nil {
				t.Fatal(err)
			}
			row := budgetResponseJSON(t, list)["total_budget"].(map[string]any)
			if legacy {
				if row["scope_basis"] != "current_settings_trial" || row["amount"] != float64(100) || row["alert_threshold"] != float64(75) {
					t.Fatalf("next-month change altered this month's explicit legacy trial: %#v", row)
				}
			} else if row["scope_basis"] != "unknown" || row["amount"] != nil {
				t.Fatalf("new next-month scope fabricated an allowance for this month: %#v", row)
			}
			prior, err := svc.List(userID, current.AddDate(0, -1, 0).Format("2006-01"))
			if err != nil {
				t.Fatal(err)
			}
			if row := budgetResponseJSON(t, prior)["total_budget"].(map[string]any); row["scope_basis"] != "unknown" || row["amount"] != nil {
				t.Fatalf("legacy transition must not fabricate earlier monthly history: %#v", row)
			}
			anchor, err := repos.Budget.GetByScope(userID, nil, nil)
			if err != nil || legacy && (anchor.Amount != 100 || anchor.AlertThreshold != 75) {
				t.Fatalf("legacy anchor was rewritten: %#v %v", anchor, err)
			}
			if _, err := svc.SetRevision(userID, budgetRevisionRequest(current.Format("2006-01"), 1, 125, true)); err != nil {
				t.Fatal(err)
			}
			recorded, err := svc.List(userID, current.Format("2006-01"))
			if err != nil || recorded.TotalBudget.Amount != 125 || recorded.TotalBudget.ScopeBasis != "recorded" {
				t.Fatalf("an actual monthly rule did not supersede the trial marker: %#v %v", recorded, err)
			}
		})
	}
}

func TestBudgetRevisionSummaryRetainsSpendingWithoutInventingAnAllowance(t *testing.T) {
	for _, name := range []string{"unknown-before-first-version", "explicitly-inactive", "no-total-scope"} {
		t.Run(name, func(t *testing.T) {
			svc, repos, db, userID := budgetRevisionFixture(t)
			now := time.Now().In(time.Local)
			current := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.Local)
			month, amount, active := current.AddDate(0, 1, 0).Format("2006-01"), money.Amount(200), true
			if name == "explicitly-inactive" {
				month, amount, active = current.Format("2006-01"), 0, false
			}
			if name != "no-total-scope" {
				if _, err := svc.SetRevision(userID, budgetRevisionRequest(month, 0, amount, active)); err != nil {
					t.Fatal(err)
				}
			}
			account := &model.Account{ID: "summary-account", UserID: userID, Name: "fixture", Type: "cash"}
			if err := repos.Account.Create(account); err != nil {
				t.Fatal(err)
			}
			if err := db.Create(&model.Transaction{
				ID: "summary-spent", UserID: userID, AccountID: account.ID, Type: "expense",
				Amount: 42, TransactionDate: current.Add(12 * time.Hour), Source: "manual",
			}).Error; err != nil {
				t.Fatal(err)
			}
			summary, err := svc.GetSummary(userID)
			if err != nil {
				t.Fatal(err)
			}
			data, err := json.Marshal(summary)
			if err != nil {
				t.Fatal(err)
			}
			var row map[string]any
			if err := json.Unmarshal(data, &row); err != nil {
				t.Fatal(err)
			}
			if row["total_spent"] != float64(42) || row["total_amount"] != nil || row["percentage"] != nil || row["daily_available"] != nil {
				t.Fatalf("summary lost known spending or invented zero allowance/ratio: %#v", row)
			}
		})
	}
}

func TestBudgetRevisionConcurrentCASHasOneFactAndExactReplay(t *testing.T) {
	for _, same := range []bool{true, false} {
		t.Run(map[bool]string{true: "identical-replay", false: "conflicting-writes"}[same], func(t *testing.T) {
			svc, _, db, userID := budgetRevisionFixture(t)
			month := time.Now().In(time.Local).Format("2006-01")
			start := make(chan struct{})
			var wg sync.WaitGroup
			results := make(chan error, 2)
			for i := 0; i < 2; i++ {
				wg.Add(1)
				go func(i int) {
					defer wg.Done()
					<-start
					amount := money.Amount(100)
					if !same {
						amount += money.Amount(i)
					}
					_, err := svc.SetRevision(userID, budgetRevisionRequest(month, 0, amount, true))
					results <- err
				}(i)
			}
			close(start)
			wg.Wait()
			close(results)
			conflicts := 0
			for err := range results {
				if errors.Is(err, ErrBudgetRevisionConflict) {
					conflicts++
				} else if err != nil {
					t.Fatal(err)
				}
			}
			if same && conflicts != 0 || !same && conflicts != 1 {
				t.Fatalf("conflicts=%d identical=%v", conflicts, same)
			}
			var count int64
			if err := db.Model(&model.BudgetRevision{}).Count(&count).Error; err != nil || count != 1 {
				t.Fatalf("facts=%d error=%v", count, err)
			}
		})
	}
}

func TestBudgetRevisionValidationOwnershipStopAndRetiredCategory(t *testing.T) {
	svc, repos, db, userID := budgetRevisionFixture(t)
	month := time.Now().In(time.Local).Format("2006-01")
	for name, change := range map[string]func(*SetBudgetRevisionRequest){
		"missing-token":  func(req *SetBudgetRevisionRequest) { req.ExpectedRevision = nil },
		"missing-state":  func(req *SetBudgetRevisionRequest) { req.IsActive = nil },
		"zero-active":    func(req *SetBudgetRevisionRequest) { req.Amount = 0 },
		"negative":       func(req *SetBudgetRevisionRequest) { req.Amount = -1 },
		"low-threshold":  func(req *SetBudgetRevisionRequest) { req.AlertThreshold = 0 },
		"high-threshold": func(req *SetBudgetRevisionRequest) { req.AlertThreshold = 101 },
		"past": func(req *SetBudgetRevisionRequest) {
			req.EffectiveMonth = time.Now().AddDate(0, -1, 0).Format("2006-01")
		},
		"far-future": func(req *SetBudgetRevisionRequest) {
			req.EffectiveMonth = time.Now().AddDate(0, 2, 0).Format("2006-01")
		},
		"bad-month": func(req *SetBudgetRevisionRequest) { req.EffectiveMonth = "2026-1" },
	} {
		t.Run(name, func(t *testing.T) {
			req := budgetRevisionRequest(month, 0, 100, true)
			change(&req)
			if _, err := svc.SetRevision(userID, req); err == nil {
				t.Fatal("invalid revision was accepted")
			}
		})
	}
	other := &model.User{Username: "budget-other", PasswordHash: "fixture"}
	if err := repos.User.Create(other); err != nil {
		t.Fatal(err)
	}
	category := &model.Category{ID: "retired-budget-category", UserID: userID, Type: "expense", Name: "Retired"}
	if err := repos.Category.Create(category); err != nil {
		t.Fatal(err)
	}
	req := budgetRevisionRequest(month, 0, money.FromCents(1), true)
	req.CategoryID = &category.ID
	if _, err := svc.SetRevision(other.ID, req); !errors.Is(err, ErrCategoryNotFound) {
		t.Fatalf("foreign category accepted: %v", err)
	}
	first, err := svc.SetRevision(userID, req)
	if err != nil {
		t.Fatal(err)
	}
	if err := repos.Category.Delete(category.ID); err != nil {
		t.Fatal(err)
	}
	if replay, err := svc.SetRevision(userID, req); err != nil || replay.ID != first.ID {
		t.Fatalf("archive broke exact replay: %#v %v", replay, err)
	}
	stop := budgetRevisionRequest(month, 1, 0, false)
	stop.CategoryID = &category.ID
	if _, err := svc.SetRevision(userID, stop); err != nil {
		t.Fatal(err)
	}
	list, err := svc.List(userID, month)
	if err != nil {
		t.Fatal(err)
	}
	row := budgetResponseJSON(t, list)["category_budgets"].([]any)[0].(map[string]any)
	if row["scope_basis"] != "inactive" || row["amount"] != nil || row["remaining"] != nil || row["percentage"] != nil || row["category_name"] != "Retired" {
		t.Fatalf("stop or retired identity lost: %#v", row)
	}
	otherList, err := svc.List(other.ID, month)
	if err != nil || len(otherList.CategoryBudgets) != 0 {
		t.Fatalf("revision leaked to another user: %#v %v", otherList, err)
	}
	var count int64
	if err := db.Model(&model.BudgetRevision{}).Count(&count).Error; err != nil || count != 2 {
		t.Fatalf("invalid input or replay created facts: %d %v", count, err)
	}
}

func TestBudgetRevisionAllowanceDoesNotFreezeActualUsage(t *testing.T) {
	svc, repos, db, userID := budgetRevisionFixture(t)
	now := time.Now().In(time.Local)
	if _, err := svc.SetRevision(userID, budgetRevisionRequest(now.Format("2006-01"), 0, 100, true)); err != nil {
		t.Fatal(err)
	}
	account := &model.Account{ID: "usage-account", UserID: userID, Name: "fixture", Type: "cash"}
	if err := repos.Account.Create(account); err != nil {
		t.Fatal(err)
	}
	tx := &model.Transaction{ID: "usage-correction", UserID: userID, AccountID: account.ID, Type: "expense", Amount: 30, TransactionDate: now, Source: "manual"}
	if err := db.Create(tx).Error; err != nil {
		t.Fatal(err)
	}
	before, err := svc.List(userID, now.Format("2006-01"))
	if err != nil || before.TotalBudget.Spent != 30 {
		t.Fatalf("initial usage=%#v %v", before, err)
	}
	if err := db.Model(tx).Update("amount_cents", 4500).Error; err != nil {
		t.Fatal(err)
	}
	after, err := svc.List(userID, now.Format("2006-01"))
	if err != nil || after.TotalBudget.Spent != 45 || after.TotalBudget.Amount != 100 || after.TotalBudget.Revision != 1 {
		t.Fatalf("allowance and usage dimensions were mixed: %#v %v", after, err)
	}
}

func TestBudgetRevisionMonthMetadataUsesExistingServerLocalBoundary(t *testing.T) {
	previous := time.Local
	time.Local = time.FixedZone("server-test-west", -5*60*60)
	t.Cleanup(func() { time.Local = previous })
	svc, repos, _, userID := budgetRevisionFixture(t)
	month := "2026-03"
	start, end, err := budgetMonthRange(month)
	if err != nil || start.Location() != time.Local || start.UTC().Format(time.RFC3339) != "2026-03-01T05:00:00Z" ||
		!end.Add(time.Nanosecond).Equal(start.AddDate(0, 1, 0)) {
		t.Fatalf("month boundary no longer follows server local: %v %v %v", start, end, err)
	}
	result, err := repos.Budget.ResolveByMonth(userID, month)
	if err != nil || result.Metadata.MonthTimezone != "server-test-west" ||
		result.Metadata.MonthUTCOffsetSeconds != -5*60*60 || result.Metadata.MonthTimezoneBasis != "server_local" {
		t.Fatalf("metadata falsely chose a ledger timezone: %#v %v", result, err)
	}
	if _, err := svc.List(userID, month); err != nil {
		t.Fatal(err)
	}
}

func TestBudgetRevisionExactOldRequestRemainsRetryableAfterMonthBoundary(t *testing.T) {
	svc, repos, db, userID := budgetRevisionFixture(t)
	current := time.Now().In(time.Local)
	past := time.Date(current.Year(), current.Month()-1, 1, 0, 0, 0, 0, time.Local)
	anchor := &model.Budget{ID: "old-retry-anchor", UserID: userID, Amount: 50}
	if err := repos.Budget.Create(anchor); err != nil {
		t.Fatal(err)
	}
	revision := &model.BudgetRevision{
		ID: "old-retry-fact", UserID: userID, BudgetID: anchor.ID, Revision: 1,
		EffectiveMonth: past.Format("2006-01"), Amount: 75, AlertThreshold: 80, IsActive: true, CreatedAt: past,
	}
	if err := db.Create(revision).Error; err != nil {
		t.Fatal(err)
	}
	result, err := svc.SetRevision(userID, budgetRevisionRequest(past.Format("2006-01"), 0, 75, true))
	if err != nil || result.ID != revision.ID {
		t.Fatalf("exact old request could not replay: %#v %v", result, err)
	}
	if _, err := svc.SetRevision(userID, budgetRevisionRequest(past.Format("2006-01"), 1, 80, true)); !errors.Is(err, ErrBudgetEffectiveMonth) {
		t.Fatalf("old replay exemption allowed a new historical rule: %v", err)
	}
}

func TestBudgetRevisionCASReplayPreservesLegacyAnchorAndEffectiveOrder(t *testing.T) {
	svc, repos, db, userID := budgetRevisionFixture(t)
	legacy, err := svc.SetTotalBudget(userID, SetBudgetRequest{Amount: 100, AlertThreshold: 75})
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().In(time.Local)
	current := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.Local)
	month, next := current.Format("2006-01"), current.AddDate(0, 1, 0).Format("2006-01")
	req := budgetRevisionRequest(month, 0, 200, true)
	first, err := svc.SetRevision(userID, req)
	if err != nil {
		t.Fatal(err)
	}
	replay, err := svc.SetRevision(userID, req)
	if err != nil || replay.ID != first.ID || replay.Revision != 1 {
		t.Fatalf("same expected revision and payload did not replay: %#v %v", replay, err)
	}
	if _, err := svc.SetRevision(userID, budgetRevisionRequest(month, 0, 210, true)); !errors.Is(err, ErrBudgetRevisionConflict) {
		t.Fatalf("stale different payload error = %v", err)
	}
	if _, err := svc.SetRevision(userID, budgetRevisionRequest(next, 1, 300, true)); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.SetRevision(userID, budgetRevisionRequest(month, 2, 250, true)); err != nil {
		t.Fatal(err)
	}
	for selected, want := range map[string]money.Amount{month: 250, next: 300, current.AddDate(0, 2, 0).Format("2006-01"): 300} {
		list, err := svc.List(userID, selected)
		if err != nil || list.TotalBudget == nil || list.TotalBudget.Amount != want || list.TotalBudget.LatestRevision != 3 {
			t.Fatalf("%s allowance=%#v want=%v error=%v", selected, list, want, err)
		}
	}
	if _, err := svc.SetTotalBudget(userID, SetBudgetRequest{Amount: 999}); !errors.Is(err, ErrBudgetUpgradeRequired) {
		t.Fatalf("legacy write bypassed version guard: %v", err)
	}
	if err := svc.Delete(legacy.ID, userID); !errors.Is(err, ErrBudgetUpgradeRequired) {
		t.Fatalf("legacy delete removed recorded scope: %v", err)
	}
	after, err := repos.Budget.GetByID(legacy.ID)
	if err != nil || after.Amount != 100 || after.AlertThreshold != 75 || !after.UpdatedAt.Equal(legacy.UpdatedAt) {
		t.Fatalf("recorded rule rewrote legacy allowance/timestamp: %#v %v", after, err)
	}
	var count int64
	if err := db.Model(&model.BudgetRevision{}).Where("user_id = ?", userID).Count(&count).Error; err != nil || count != 3 {
		t.Fatalf("revision count=%d want=3 error=%v", count, err)
	}
}
