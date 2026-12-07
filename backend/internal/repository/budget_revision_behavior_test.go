package repository

import (
	"context"
	"errors"
	"math"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
	"gorm.io/gorm"
)

// These are characterization tests: the repository already implements these
// behaviors. Fixtures and failure triggers exist only in a temporary SQLite DB.
func newBehaviorFixture(t *testing.T) (*Repositories, *model.User, *model.User) {
	t.Helper()
	repos, owner, other := newRepositoryTestFixture(t)
	sqlDB, err := repos.Account.DB().DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })
	return repos, owner, other
}

func mustBehaviorExec(t *testing.T, db *gorm.DB, query string, args ...any) {
	t.Helper()
	if err := db.Exec(query, args...).Error; err != nil {
		t.Fatal(err)
	}
}

func TestBudgetMonthResolutionSelectsEffectiveRuleWithoutRewritingHistory(t *testing.T) {
	repos, owner, other := newBehaviorFixture(t)
	db := repos.Budget.db
	for _, row := range []model.Budget{
		{ID: "legacy", UserID: owner.ID, Amount: 1100, AlertThreshold: 70},
		{ID: "versioned", UserID: owner.ID, Amount: 2200, AlertThreshold: 71},
		{ID: "foreign", UserID: other.ID, Amount: 9999},
	} {
		if err := repos.Budget.Create(&row); err != nil {
			t.Fatal(err)
		}
	}
	// Revision order differs from effective-month order: backdated corrections
	// must not replace a later month's rule, and same-month corrections win ties.
	revisions := []model.BudgetRevision{
		{ID: "r1", UserID: owner.ID, BudgetID: "versioned", Revision: 1, EffectiveMonth: "2026-03", LegacyTrialMonth: "2026-02", Amount: 3000, AlertThreshold: 72, IsActive: true},
		{ID: "r2", UserID: owner.ID, BudgetID: "versioned", Revision: 2, EffectiveMonth: "2026-05", Amount: 5000, AlertThreshold: 75, IsActive: true},
		{ID: "r3", UserID: owner.ID, BudgetID: "versioned", Revision: 3, EffectiveMonth: "2026-03", Amount: 3300, AlertThreshold: 73, IsActive: true},
		{ID: "r4", UserID: owner.ID, BudgetID: "versioned", Revision: 4, EffectiveMonth: "2026-06", Amount: 6000, AlertThreshold: 76, IsActive: false},
		// A malformed historical association must not leak another user's rule.
		{ID: "foreign-rule", UserID: other.ID, BudgetID: "versioned", Revision: 99, EffectiveMonth: "2026-01", Amount: 9999, IsActive: true},
	}
	if err := db.Create(&revisions).Error; err != nil {
		t.Fatal(err)
	}
	var before []model.BudgetRevision
	if err := db.Order("id").Find(&before).Error; err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		month, basis, applied string
		amount                money.Amount
		threshold, unknown    int
		active                bool
	}{
		{"2026-01", BudgetBasisUnknown, "", 0, 71, 1, false},
		{"2026-02", BudgetBasisTrial, "", 2200, 71, 0, true},
		{"2026-03", BudgetBasisRecorded, "r3", 3300, 73, 0, true},
		{"2026-04", BudgetBasisRecorded, "r3", 3300, 73, 0, true},
		{"2026-05", BudgetBasisRecorded, "r2", 5000, 75, 0, true},
		{"2026-06", BudgetBasisInactive, "r4", 6000, 76, 0, false},
	} {
		t.Run(tc.month, func(t *testing.T) {
			result, err := repos.Budget.ResolveByMonth(owner.ID, tc.month)
			if err != nil {
				t.Fatal(err)
			}
			if result.Metadata.Month != tc.month || result.Metadata.UnknownScopeCount != tc.unknown || len(result.Budgets) != 2 {
				t.Fatalf("resolution scope/metadata = %+v", result)
			}
			for _, resolved := range result.Budgets {
				if resolved.Budget.ID == "legacy" {
					if resolved.ScopeBasis != BudgetBasisTrial || resolved.Budget.Amount != 1100 || resolved.LatestRevision != 0 || resolved.AppliedRevision != nil {
						t.Fatalf("legacy budget changed: %+v", resolved)
					}
					continue
				}
				if resolved.Budget.ID != "versioned" || resolved.ScopeBasis != tc.basis || resolved.Budget.Amount != tc.amount ||
					resolved.Budget.AlertThreshold != tc.threshold || resolved.Budget.IsActive != tc.active || resolved.LatestRevision != 4 {
					t.Fatalf("resolved rule = %+v, want %+v", resolved, tc)
				}
				if tc.applied == "" {
					if resolved.AppliedRevision != nil {
						t.Fatal("future revision applied early")
					}
				} else if resolved.AppliedRevision == nil || resolved.AppliedRevision.ID != tc.applied {
					t.Fatalf("wrong applied revision: %+v", resolved.AppliedRevision)
				}
			}
		})
	}
	stored, err := repos.Budget.GetByID("versioned")
	if err != nil || stored.Amount != 2200 || stored.AlertThreshold != 71 || !stored.IsActive {
		t.Fatalf("read materialized a monthly rule into legacy state: %+v %v", stored, err)
	}
	var after []model.BudgetRevision
	if err := db.Order("id").Find(&after).Error; err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(before, after) {
		t.Fatalf("resolution rewrote revisions: before=%+v after=%+v", before, after)
	}
}

func TestBudgetMonthResolutionDefaultsAndRejectsInvalidMonth(t *testing.T) {
	repos, owner, _ := newBehaviorFixture(t)
	before := time.Now().In(time.Local)
	result, err := repos.Budget.ResolveByMonth(owner.ID, "")
	after := time.Now().In(time.Local)
	if err != nil || result == nil || len(result.Budgets) != 0 || result.Metadata.UnknownScopeCount != 0 {
		t.Fatalf("empty resolution = %+v, %v", result, err)
	}
	if result.Metadata.Month != before.Format("2006-01") && result.Metadata.Month != after.Format("2006-01") {
		t.Fatalf("default month is not current: %+v", result.Metadata)
	}
	month, err := time.Parse("2006-01", result.Metadata.Month)
	if err != nil || result.Metadata.CurrentMonth != result.Metadata.Month || result.Metadata.NextMonth != month.AddDate(0, 1, 0).Format("2006-01") || result.Metadata.MonthTimezone == "" {
		t.Fatalf("month metadata is inconsistent: %+v", result.Metadata)
	}
	for _, invalid := range []string{"2026-13", "2026-00", "2026-1", "2026-01-01", "not-a-month"} {
		if value, err := repos.Budget.ResolveByMonth(owner.ID, invalid); !errors.Is(err, ErrBudgetRevisionMonth) || value != nil {
			t.Fatalf("month %q: value=%+v err=%v", invalid, value, err)
		}
	}
}

func TestBudgetRevisionAppendReplayAndConflictPreserveCommittedRules(t *testing.T) {
	repos, owner, other := newBehaviorFixture(t)
	candidate := model.BudgetRevision{EffectiveMonth: "2026-06", Amount: 10000, AlertThreshold: 80, IsActive: true}
	unchanged := candidate
	if replay, err := repos.Budget.FindRevisionReplay(owner.ID, nil, nil, 0, &candidate); err != nil || replay != nil {
		t.Fatalf("absent scope replay=%+v err=%v", replay, err)
	}
	if _, err := repos.Budget.AppendRevision(owner.ID, nil, nil, 1, &candidate); !errors.Is(err, ErrBudgetRevisionConflict) {
		t.Fatalf("nonzero version created missing scope: %v", err)
	}
	first, err := repos.Budget.AppendRevision(owner.ID, nil, nil, 0, &candidate)
	if err != nil || first == nil || first.Revision != 1 || first.UserID != owner.ID || first.ID == "" || first.BudgetID == "" || first.LegacyTrialMonth != "" {
		t.Fatalf("first revision=%+v err=%v", first, err)
	}
	if !reflect.DeepEqual(candidate, unchanged) {
		t.Fatal("append mutated caller's candidate")
	}
	secondCandidate := candidate
	secondCandidate.Amount = 12000
	second, err := repos.Budget.AppendRevision(owner.ID, nil, nil, 1, &secondCandidate)
	if err != nil || second == nil || second.Revision != 2 || second.BudgetID != first.BudgetID {
		t.Fatalf("second revision=%+v err=%v", second, err)
	}
	for _, replayFn := range []struct {
		name string
		call func() (*model.BudgetRevision, error)
	}{
		{"lookup", func() (*model.BudgetRevision, error) {
			return repos.Budget.FindRevisionReplay(owner.ID, nil, nil, 0, &candidate)
		}},
		{"append", func() (*model.BudgetRevision, error) {
			return repos.Budget.AppendRevision(owner.ID, nil, nil, 0, &candidate)
		}},
	} {
		t.Run(replayFn.name, func(t *testing.T) {
			replayed, err := replayFn.call()
			if err != nil || replayed == nil || replayed.ID != first.ID || !replayed.CreatedAt.Equal(first.CreatedAt) {
				t.Fatalf("old committed request was not replayed: %+v %v", replayed, err)
			}
		})
	}
	for _, tc := range []struct {
		name string
		edit func(*model.BudgetRevision)
	}{
		{"month", func(r *model.BudgetRevision) { r.EffectiveMonth = "2026-07" }},
		{"amount", func(r *model.BudgetRevision) { r.Amount = 10001 }},
		{"threshold", func(r *model.BudgetRevision) { r.AlertThreshold = 81 }},
		{"active", func(r *model.BudgetRevision) { r.IsActive = false }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			changed := candidate
			tc.edit(&changed)
			if replay, err := repos.Budget.FindRevisionReplay(owner.ID, nil, nil, 0, &changed); err != nil || replay != nil {
				t.Fatalf("different request replayed: %+v %v", replay, err)
			}
			if revision, err := repos.Budget.AppendRevision(owner.ID, nil, nil, 0, &changed); !errors.Is(err, ErrBudgetRevisionConflict) || revision != nil {
				t.Fatalf("stale request accepted: %+v %v", revision, err)
			}
		})
	}
	if replay, err := repos.Budget.FindRevisionReplay(owner.ID, nil, nil, math.MaxUint64, &candidate); err != nil || replay != nil {
		t.Fatalf("overflowed revision replay: %+v %v", replay, err)
	}
	if _, err := repos.Budget.AppendRevision(owner.ID, nil, nil, math.MaxUint64, &candidate); !errors.Is(err, ErrBudgetRevisionConflict) {
		t.Fatalf("overflowed expected revision accepted: %v", err)
	}
	if replay, err := repos.Budget.FindRevisionReplay(other.ID, nil, nil, 0, &candidate); err != nil || replay != nil {
		t.Fatalf("foreign replay leaked: %+v %v", replay, err)
	}
	foreign, err := repos.Budget.AppendRevision(other.ID, nil, nil, 0, &candidate)
	if err != nil || foreign == nil || foreign.UserID != other.ID || foreign.BudgetID == first.BudgetID {
		t.Fatalf("foreign scope reused owner's budget: %+v %v", foreign, err)
	}
	var rows []model.BudgetRevision
	if err := repos.Budget.db.Where("user_id = ?", owner.ID).Order("revision").Find(&rows).Error; err != nil {
		t.Fatal(err)
	}
	if len(rows) != 2 || rows[0].Amount != 10000 || rows[1].Amount != 12000 || rows[0].ID != first.ID || rows[1].ID != second.ID {
		t.Fatalf("conflicts/retries rewrote history: %+v", rows)
	}
}

func TestLegacyBudgetScopeUpgradeKeepsExplicitTrialMonth(t *testing.T) {
	repos, owner, _ := newBehaviorFixture(t)
	legacy, err := repos.Budget.SetLegacyScope(owner.ID, nil, nil, 5000, 0)
	if err != nil || legacy == nil || legacy.AlertThreshold != 80 {
		t.Fatalf("new legacy scope=%+v err=%v", legacy, err)
	}
	for _, tc := range []struct{ threshold, want int }{{65, 65}, {0, 65}} {
		updated, err := repos.Budget.SetLegacyScope(owner.ID, nil, nil, 6000, tc.threshold)
		if err != nil || updated == nil || updated.ID != legacy.ID || updated.Amount != 6000 || updated.AlertThreshold != tc.want {
			t.Fatalf("legacy update=%+v err=%v", updated, err)
		}
	}
	now := time.Now().In(time.Local)
	current := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.Local)
	candidate := &model.BudgetRevision{EffectiveMonth: current.AddDate(0, 1, 0).Format("2006-01"), Amount: 9000, AlertThreshold: 90, IsActive: true}
	revision, err := repos.Budget.AppendRevision(owner.ID, nil, nil, 0, candidate)
	if err != nil || revision == nil || revision.LegacyTrialMonth != current.Format("2006-01") || revision.BudgetID != legacy.ID {
		t.Fatalf("upgrade lost legacy trial: %+v %v", revision, err)
	}
	if _, err := repos.Budget.SetLegacyScope(owner.ID, nil, nil, 1, 1); !errors.Is(err, ErrBudgetUpgradeRequired) {
		t.Fatalf("legacy overwrite accepted: %v", err)
	}
	stored, err := repos.Budget.GetByID(legacy.ID)
	if err != nil || stored.Amount != 6000 || stored.AlertThreshold != 65 {
		t.Fatalf("upgrade rewrote legacy allowance: %+v %v", stored, err)
	}
	if _, err := repos.Budget.AppendRevision(999999, nil, nil, 0, candidate); !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatalf("nonexistent owner accepted: %v", err)
	}
	if _, err := repos.Budget.SetLegacyScope(999999, nil, nil, 100, 80); !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatalf("legacy scope for nonexistent owner accepted: %v", err)
	}
}

func TestBudgetRevisionDuplicateScopeFailsWithoutAppending(t *testing.T) {
	repos, owner, _ := newBehaviorFixture(t)
	for _, id := range []string{"duplicate-1", "duplicate-2"} {
		if err := repos.Budget.Create(&model.Budget{ID: id, UserID: owner.ID, Amount: 500}); err != nil {
			t.Fatal(err)
		}
	}
	if revision, err := repos.Budget.AppendRevision(owner.ID, nil, nil, 0, &model.BudgetRevision{EffectiveMonth: "2026-06", Amount: 600}); !errors.Is(err, ErrBudgetRevisionConflict) || revision != nil {
		t.Fatalf("ambiguous scope accepted: %+v %v", revision, err)
	}
	var count int64
	if err := repos.Budget.db.Model(&model.BudgetRevision{}).Count(&count).Error; err != nil || count != 0 {
		t.Fatalf("ambiguous scope wrote a revision: count=%d err=%v", count, err)
	}
}

func TestBudgetRevisionInsertFailureRollsBackNewScope(t *testing.T) {
	repos, owner, _ := newBehaviorFixture(t)
	db := repos.Budget.db
	mustBehaviorExec(t, db, `CREATE TRIGGER reject_revision BEFORE INSERT ON budget_revisions BEGIN SELECT RAISE(ABORT, 'revision storage rejected'); END`)
	candidate := &model.BudgetRevision{EffectiveMonth: "2026-06", Amount: 5000, AlertThreshold: 80, IsActive: true}
	result, err := repos.Budget.AppendRevision(owner.ID, nil, nil, 0, candidate)
	if err == nil || !strings.Contains(err.Error(), "revision storage rejected") || result != nil {
		t.Fatalf("insert failure was swallowed: %+v %v", result, err)
	}
	if _, err := repos.Budget.GetByScope(owner.ID, nil, nil); !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatalf("failed append left an orphan scope: %v", err)
	}
	mustBehaviorExec(t, db, `DROP TRIGGER reject_revision`)
	if result, err := repos.Budget.AppendRevision(owner.ID, nil, nil, 0, candidate); err != nil || result == nil || result.Revision != 1 {
		t.Fatalf("retry after storage recovery failed: %+v %v", result, err)
	}
}

func TestBudgetRevisionReadErrorsAndCancellationAreNotEmptySuccess(t *testing.T) {
	repos, owner, _ := newBehaviorFixture(t)
	candidate := &model.BudgetRevision{EffectiveMonth: "2026-06", Amount: 5000, AlertThreshold: 80, IsActive: true}
	if _, err := repos.Budget.SetLegacyScope(owner.ID, nil, nil, 1000, 80); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	cancelled := NewBudgetRepository(repos.Budget.db.WithContext(ctx))
	for name, call := range map[string]func() error{
		"resolve": func() error { _, err := cancelled.ResolveByMonth(owner.ID, "2026-06"); return err },
		"replay":  func() error { _, err := cancelled.FindRevisionReplay(owner.ID, nil, nil, 0, candidate); return err },
		"append":  func() error { _, err := cancelled.AppendRevision(owner.ID, nil, nil, 0, candidate); return err },
		"legacy":  func() error { _, err := cancelled.SetLegacyScope(owner.ID, nil, nil, 9000, 80); return err },
	} {
		t.Run(name, func(t *testing.T) {
			if err := call(); !errors.Is(err, context.Canceled) {
				t.Fatalf("cancellation lost: %v", err)
			}
		})
	}
	stored, err := repos.Budget.GetTotalBudget(owner.ID)
	if err != nil || stored.Amount != 1000 {
		t.Fatalf("cancelled write changed state: %+v %v", stored, err)
	}
	mustBehaviorExec(t, repos.Budget.db, `DROP TABLE budget_revisions`)
	for name, call := range map[string]func() error{
		"resolve": func() error { _, err := repos.Budget.ResolveByMonth(owner.ID, "2026-06"); return err },
		"replay":  func() error { _, err := repos.Budget.FindRevisionReplay(owner.ID, nil, nil, 0, candidate); return err },
		"append":  func() error { _, err := repos.Budget.AppendRevision(owner.ID, nil, nil, 0, candidate); return err },
		"legacy":  func() error { _, err := repos.Budget.SetLegacyScope(owner.ID, nil, nil, 9000, 80); return err },
		"update":  func() error { changed := *stored; changed.Amount = 9000; return repos.Budget.Update(&changed) },
		"delete":  func() error { return repos.Budget.Delete(stored.ID) },
	} {
		t.Run("storage/"+name, func(t *testing.T) {
			if err := call(); err == nil || !strings.Contains(err.Error(), "budget_revisions") {
				t.Fatalf("revision storage failure lost: %v", err)
			}
		})
	}
	stored, err = repos.Budget.GetTotalBudget(owner.ID)
	if err != nil || stored.Amount != 1000 {
		t.Fatalf("failed guard allowed legacy mutation: %+v %v", stored, err)
	}
}
