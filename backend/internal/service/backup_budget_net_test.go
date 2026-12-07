package service

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
	"gorm.io/gorm"
)

func backup211Fixture(t *testing.T) *backupIntegrityFixture {
	t.Helper()
	f := newBackupIntegrityFixture(t)
	if err := f.db.AutoMigrate(&model.BudgetRevision{}, &model.NetWorthDecision{}); err != nil {
		t.Fatal(err)
	}
	return f
}

func backup211LegacyWire(t *testing.T, version string) []byte {
	t.Helper()
	source := backup211Fixture(t)
	if _, err := NewAccountService(source.repos.Account).Create(source.user.ID, CreateAccountRequest{
		Name: "Synthetic legacy account", Type: "cash", InitialBalance: 41, IdempotencyKey: "legacy-backup-account",
	}); err != nil {
		t.Fatal(err)
	}
	backup, err := source.service.CreateBackup(source.user.ID)
	if err != nil {
		t.Fatal(err)
	}
	backup.Version = version
	if version != "2.9" && version != "2.10" {
		backup.RepaymentRequests = nil
	}
	if version == "2.1" {
		backup.Attachments = nil
	}
	if version == "2.6" || version == "2.7" {
		backup.Inventory = &inventoryBackupData{
			Categories: []backupInventoryCategory{}, Items: []backupInventoryItem{},
			Batches: []backupInventoryBatch{}, Requests: []backupInventoryRequest{},
		}
	}
	data, err := json.Marshal(backup)
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func TestBackup211LegacyRejectsNewFactsBeforeReplacingData(t *testing.T) {
	for _, version := range []string{"2.1", "2.2", "2.3", "2.4", "2.5", "2.6", "2.7", "2.8", "2.9", "2.10"} {
		t.Run(version, func(t *testing.T) {
			original := backup211LegacyWire(t, version)
			control := backup211Fixture(t)
			if err := control.service.RestoreBackup(control.user.ID, writeRawBackupFile(t, original)); err != nil {
				t.Fatalf("genuine old-format control is invalid: %v", err)
			}
			for _, field := range []struct{ name, alias string }{
				{"budget_revisions", "BudgetRevisions"},
				{"net_worth_decisions", "NetWorthDecisions"},
			} {
				for _, key := range []string{field.name, strings.ToUpper(field.name), field.alias} {
					for _, value := range []string{"[]", "null", "0", `""`} {
						t.Run(key+"/"+value, func(t *testing.T) {
							target := backup211Fixture(t)
							createAccountForTest(t, target.repos, target.user.ID, 73)
							before, err := target.service.CreateBackup(target.user.ID)
							if err != nil {
								t.Fatal(err)
							}
							// Inject raw JSON without normalizing aliases or values.
							payload := []byte(fmt.Sprintf("{%q:%s,%s", key, value, original[1:]))
							if err := target.service.RestoreBackup(target.user.ID, writeRawBackupFile(t, payload)); !errors.Is(err, ErrInvalidBackupFormat) {
								t.Errorf("legacy envelope silently accepted new facts: %v", err)
							}
							after, err := target.service.CreateBackup(target.user.ID)
							if err != nil {
								t.Fatal(err)
							}
							after.ExportedAt = before.ExportedAt
							if !reflect.DeepEqual(before, after) {
								t.Error("rejected new facts changed target ledger/profile/files")
							}
							var accounts []model.Account
							if err := target.db.Where("user_id = ?", target.user.ID).Find(&accounts).Error; err != nil {
								t.Fatal(err)
							}
							if len(accounts) != 1 || accounts[0].CurrentBalance != 73 {
								t.Errorf("invalid legacy input replaced current balance: %#v", accounts)
							}
						})
					}
				}
			}
		})
	}
}

func seedBackup211BudgetRevisions(t *testing.T, f *backupIntegrityFixture) []model.BudgetRevision {
	t.Helper()
	if err := f.db.AutoMigrate(&model.BudgetRevision{}); err != nil {
		t.Fatal(err)
	}
	budget := model.Budget{ID: uuid.NewString(), UserID: f.user.ID, Amount: 700, Period: "monthly", AlertThreshold: 80, IsActive: true}
	if err := f.db.Create(&budget).Error; err != nil {
		t.Fatal(err)
	}
	when := time.Date(2026, 11, 3, 9, 0, 0, 0, time.UTC)
	rows := []model.BudgetRevision{
		{ID: uuid.NewString(), UserID: f.user.ID, BudgetID: budget.ID, Revision: 1, EffectiveMonth: "2026-11", Amount: 1000, AlertThreshold: 80, IsActive: false, CreatedAt: when},
		{ID: uuid.NewString(), UserID: f.user.ID, BudgetID: budget.ID, Revision: 2, EffectiveMonth: "2026-11", Amount: 1500, AlertThreshold: 70, IsActive: true, CreatedAt: when.Add(time.Minute)},
		{ID: uuid.NewString(), UserID: f.user.ID, BudgetID: budget.ID, Revision: 3, EffectiveMonth: "2026-12", Amount: 0, AlertThreshold: 80, IsActive: false, CreatedAt: when.Add(2 * time.Minute)},
	}
	if err := f.db.Create(&rows).Error; err != nil {
		t.Fatal(err)
	}
	return rows
}

func TestBackup211BudgetHistoryCrossUserRestorePreservesEveryRevision(t *testing.T) {
	source := backup211Fixture(t)
	rows := seedBackup211BudgetRevisions(t, source)
	backup, err := source.service.CreateBackup(source.user.ID)
	if err != nil {
		t.Fatal(err)
	}
	if backup.Version != "2.11" {
		t.Fatalf("budget revision facts were omitted or downgraded: version=%s", backup.Version)
	}
	data, err := json.Marshal(backup)
	if err != nil {
		t.Fatal(err)
	}
	var wire map[string]json.RawMessage
	if err := json.Unmarshal(data, &wire); err != nil {
		t.Fatal(err)
	}
	var encoded []model.BudgetRevision
	if err := json.Unmarshal(wire["budget_revisions"], &encoded); err != nil {
		t.Fatal(err)
	}
	if len(encoded) != 3 || string(wire["net_worth_decisions"]) != "[]" {
		t.Fatalf("revision history or authoritative empty decisions missing: %s", data)
	}
	target := backup211Fixture(t)
	seedBackup211BudgetRevisions(t, target)
	unrelatedBefore, err := target.service.CreateBackup(target.user.ID)
	if err != nil {
		t.Fatal(err)
	}
	other := model.User{Username: "budget-restore-target", PasswordHash: "synthetic"}
	if err := target.db.Create(&other).Error; err != nil {
		t.Fatal(err)
	}
	for attempt := 0; attempt < 2; attempt++ {
		if err := target.service.RestoreBackup(other.ID, writeRawBackupFile(t, data)); err != nil {
			t.Fatalf("restore %d: %v", attempt, err)
		}
	}
	var restored []model.BudgetRevision
	if err := target.db.Where("user_id = ?", other.ID).Order("revision").Find(&restored).Error; err != nil {
		t.Fatal(err)
	}
	for i := range rows {
		rows[i].UserID = other.ID
	}
	if !reflect.DeepEqual(rows, restored) {
		t.Fatalf("restore rewrote budget history: want=%#v got=%#v", rows, restored)
	}
	if restored[2].Amount != money.Amount(0) || restored[2].IsActive || restored[2].AlertThreshold != 80 {
		t.Fatal("zero allowance, termination or explicit threshold replaced by defaults")
	}
	unrelatedAfter, err := target.service.CreateBackup(target.user.ID)
	if err != nil {
		t.Fatal(err)
	}
	unrelatedAfter.ExportedAt = unrelatedBefore.ExportedAt
	if !reflect.DeepEqual(unrelatedBefore, unrelatedAfter) {
		t.Fatal("cross-user revision restore changed unrelated owner")
	}
}

func TestBackup211LegacyTrialMonthSurvivesCrossUserRestoreWithoutInference(t *testing.T) {
	for _, trialMonth := range []string{"", "2026-11"} {
		t.Run("trial="+trialMonth, func(t *testing.T) {
			source := backup211Fixture(t)
			rows := seedBackup211BudgetRevisions(t, source)
			if err := source.db.Where("budget_id = ?", rows[0].BudgetID).Delete(&model.BudgetRevision{}).Error; err != nil {
				t.Fatal(err)
			}
			row := rows[0]
			row.EffectiveMonth, row.LegacyTrialMonth = "2026-12", trialMonth
			if err := source.db.Create(&row).Error; err != nil {
				t.Fatal(err)
			}
			backup, err := source.service.CreateBackup(source.user.ID)
			if err != nil {
				t.Fatal(err)
			}
			data, err := json.Marshal(backup)
			if err != nil {
				t.Fatal(err)
			}
			if !strings.Contains(string(data), fmt.Sprintf(`"legacy_trial_month":%q`, trialMonth)) {
				t.Errorf("2.11 omitted explicit legacy trial evidence: %s", data)
			}
			target := backup211Fixture(t)
			other := model.User{Username: "trial-target", PasswordHash: "synthetic"}
			if err := target.db.Create(&other).Error; err != nil {
				t.Fatal(err)
			}
			if err := target.service.RestoreBackup(other.ID, writeRawBackupFile(t, data)); err != nil {
				t.Fatal(err)
			}
			var restored model.BudgetRevision
			if err := target.db.First(&restored, "id = ?", row.ID).Error; err != nil {
				t.Fatal(err)
			}
			row.UserID = other.ID
			if !reflect.DeepEqual(restored, row) {
				t.Errorf("restore lost or inferred trial month: got=%#v want=%#v", restored, row)
			}
			for _, month := range []string{"2026-10", "2026-11", "2026-12"} {
				resolved, err := target.repos.Budget.ResolveByMonth(other.ID, month)
				if err != nil || len(resolved.Budgets) != 1 {
					t.Fatalf("month resolution: %#v %v", resolved, err)
				}
				want := "unknown"
				if month == "2026-12" {
					want = "inactive"
				} else if month == trialMonth {
					want = "current_settings_trial"
				}
				if resolved.Budgets[0].ScopeBasis != want {
					t.Errorf("%s basis=%s want=%s", month, resolved.Budgets[0].ScopeBasis, want)
				}
				if want == "current_settings_trial" && resolved.Budgets[0].Budget.Amount != 700 {
					t.Errorf("trial rewrote legacy allowance: %#v", resolved.Budgets[0])
				}
			}
		})
	}
}

func seedBackup211NetWorthDecisions(t *testing.T, f *backupIntegrityFixture) []model.NetWorthDecision {
	t.Helper()
	account := model.Account{ID: uuid.NewString(), UserID: f.user.ID, Name: "Synthetic receivable", Type: "receivable", InitialBalance: 300, CurrentBalance: 300}
	if err := f.db.Create(&account).Error; err != nil {
		t.Fatal(err)
	}
	loan := model.Lending{ID: uuid.NewString(), UserID: f.user.ID, Type: "lend_out", ContactName: "Synthetic declaration",
		Principal: 300, CurrentBalance: 300, LendDate: time.Date(2026, 11, 1, 0, 0, 0, 0, time.UTC)}
	if err := f.db.Create(&loan).Error; err != nil {
		t.Fatal(err)
	}
	when := time.Date(2026, 11, 3, 10, 0, 0, 0, time.UTC)
	rows := []model.NetWorthDecision{
		{ID: uuid.NewString(), UserID: f.user.ID, SourceType: model.NetWorthSourceLending, SourceID: loan.ID, Revision: 1, SourceRevision: strings.Repeat("a", 64), Decision: model.NetWorthInclude, CreatedAt: when},
		{ID: uuid.NewString(), UserID: f.user.ID, SourceType: model.NetWorthSourceLending, SourceID: loan.ID, Revision: 2, SourceRevision: strings.Repeat("b", 64), Decision: model.NetWorthRepresented,
			RepresentedByType: model.NetWorthSourceAccount, RepresentedByID: account.ID, RepresentedByRevision: strings.Repeat("c", 64), CreatedAt: when.Add(time.Minute)},
		{ID: uuid.NewString(), UserID: f.user.ID, SourceType: model.NetWorthSourceLending, SourceID: loan.ID, Revision: 3, SourceRevision: strings.Repeat("d", 64), Decision: model.NetWorthPending, CreatedAt: when.Add(2 * time.Minute)},
	}
	if err := f.db.Create(&rows).Error; err != nil {
		t.Fatal(err)
	}
	return rows
}

func TestBackup211NetWorthHistoryCrossUserRestoreKeepsStaleHashes(t *testing.T) {
	source := backup211Fixture(t)
	rows := seedBackup211NetWorthDecisions(t, source)
	backup, err := source.service.CreateBackup(source.user.ID)
	if err != nil {
		t.Fatal(err)
	}
	if backup.Version != "2.11" {
		t.Fatalf("net worth declarations were omitted or downgraded: version=%s", backup.Version)
	}
	target := backup211Fixture(t)
	other := model.User{Username: "net-worth-restore-target", PasswordHash: "synthetic"}
	if err := target.db.Create(&other).Error; err != nil {
		t.Fatal(err)
	}
	for attempt := 0; attempt < 2; attempt++ {
		if err := target.service.RestoreBackup(other.ID, writeBackupFile(t, backup)); err != nil {
			t.Fatalf("restore %d: %v", attempt, err)
		}
	}
	var restored []model.NetWorthDecision
	if err := target.db.Where("user_id = ?", other.ID).Order("revision").Find(&restored).Error; err != nil {
		t.Fatal(err)
	}
	for i := range rows {
		rows[i].UserID = other.ID
	}
	if !reflect.DeepEqual(rows, restored) {
		t.Fatalf("owner remap rewrote declaration history or stale hashes: want=%#v got=%#v", rows, restored)
	}
}

func TestBackup211CrossUserRestoreKeepsCurrentNetWorthConfirmationsEffective(t *testing.T) {
	source := backup211Fixture(t)
	account := model.Account{ID: uuid.NewString(), UserID: source.user.ID, Name: "Synthetic represented receivable",
		Type: "receivable", InitialBalance: 300, CurrentBalance: 300}
	if err := source.db.Create(&account).Error; err != nil {
		t.Fatal(err)
	}
	var loans []model.Lending
	for i := 0; i < 3; i++ {
		row := model.Lending{ID: uuid.NewString(), UserID: source.user.ID, Type: "lend_out",
			ContactName: fmt.Sprintf("Synthetic receivable %d", i), Principal: 300, CurrentBalance: 300,
			LendDate: time.Date(2026, 11, 1, 0, 0, 0, 0, time.UTC)}
		if err := source.db.Create(&row).Error; err != nil {
			t.Fatal(err)
		}
		loans = append(loans, row)
	}
	plan, err := NewDebtService(source.db).CreatePlan(source.user.ID, CreateDebtPlanRequest{
		Name: "Synthetic confirmed standalone plan", Scope: "standalone", OriginalPrincipal: 100,
		OpeningPrincipal: 100, IdempotencyKey: "confirmed-standalone-plan",
	})
	if err != nil {
		t.Fatal(err)
	}
	reminders, _ := repaymentServices(source.repos)
	balance := money.Amount(50)
	reminder, err := reminders.Create(source.user.ID, CreateReminderRequest{
		Name: "Synthetic confirmed standalone reminder", PaymentDay: 15, CurrentBalance: &balance,
	})
	if err != nil {
		t.Fatal(err)
	}
	svc := NewNetWorthService(source.db)
	value, err := svc.GetCurrent(source.user.ID)
	if err != nil {
		t.Fatal(err)
	}
	findCandidate := func(value *NetWorthResponse, id string) NetWorthCandidate {
		for _, item := range value.Candidates {
			if item.SourceID == id {
				return item
			}
		}
		t.Fatalf("missing candidate %s", id)
		return NetWorthCandidate{}
	}
	item := findCandidate(value, loans[0].ID)
	value, err = svc.AppendDecision(source.user.ID, NetWorthDecisionRequest{
		SourceType: item.SourceType, SourceID: item.SourceID, SourceRevision: item.SourceRevision,
		Decision: model.NetWorthInclude,
	})
	if err != nil {
		t.Fatal(err)
	}
	for i, targetID := range []string{account.ID, loans[0].ID} {
		item = findCandidate(value, loans[i+1].ID)
		var target NetWorthTarget
		for _, candidate := range value.RepresentationTargets {
			if candidate.SourceID == targetID {
				target = candidate
			}
		}
		if target.SourceID == "" {
			t.Fatalf("missing representation target %s", targetID)
		}
		value, err = svc.AppendDecision(source.user.ID, NetWorthDecisionRequest{
			SourceType: item.SourceType, SourceID: item.SourceID, SourceRevision: item.SourceRevision,
			Decision: model.NetWorthRepresented, RepresentedByType: target.SourceType,
			RepresentedByID: target.SourceID, RepresentedByRevision: target.Revision,
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	for _, id := range []string{plan.ID, reminder.ID} {
		item = findCandidate(value, id)
		value, err = svc.AppendDecision(source.user.ID, NetWorthDecisionRequest{
			SourceType: item.SourceType, SourceID: item.SourceID, SourceRevision: item.SourceRevision,
			Decision: model.NetWorthInclude,
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	if value.PendingCount != 0 || value.ConfirmedNetWorth != 450 || value.ExtendedNetWorth == nil {
		t.Fatalf("source confirmations incomplete: %#v", value)
	}
	backup, err := source.service.CreateBackup(source.user.ID)
	if err != nil {
		t.Fatal(err)
	}
	target := backup211Fixture(t)
	other := model.User{Username: "confirmed-net-worth-target", PasswordHash: "synthetic"}
	if err := target.db.Create(&other).Error; err != nil {
		t.Fatal(err)
	}
	for attempt := 0; attempt < 2; attempt++ {
		if err := target.service.RestoreBackup(other.ID, writeBackupFile(t, backup)); err != nil {
			t.Fatal(err)
		}
		restored, err := NewNetWorthService(target.db).GetCurrent(other.ID)
		if err != nil {
			t.Fatal(err)
		}
		if restored.PendingCount != 0 || restored.Coverage != "complete" || restored.ConfirmedReceivable != 300 ||
			restored.ConfirmedPayable != 150 || restored.ConfirmedNetWorth != 450 ||
			restored.ExtendedNetWorth == nil || *restored.ExtendedNetWorth != 450 {
			t.Errorf("owner remap invalidated current declarations: %#v", restored)
		}
		for _, id := range []string{plan.ID, reminder.ID} {
			got := findCandidate(restored, id)
			if got.Decision != model.NetWorthInclude || got.SourceRevision != findCandidate(value, id).SourceRevision {
				t.Errorf("restored standalone source lost confirmation: %#v", got)
			}
		}
		for i, want := range []string{model.NetWorthInclude, model.NetWorthRepresented, model.NetWorthRepresented} {
			got := findCandidate(restored, loans[i].ID)
			if got.Decision != want || got.SourceRevision != findCandidate(value, loans[i].ID).SourceRevision {
				t.Errorf("restored source %d lost confirmation: %#v", i, got)
			}
		}
		var decisions []model.NetWorthDecision
		if err := target.db.Order("source_id, revision").Find(&decisions).Error; err != nil {
			t.Fatal(err)
		}
		if len(decisions) != 5 {
			t.Errorf("restore/read generated decision history: %#v", decisions)
		}
	}
}

func TestBackup211MissingHistoricalNetWorthReferencesStayPendingAfterRestore(t *testing.T) {
	for _, missing := range []string{"source", "representation"} {
		t.Run(missing, func(t *testing.T) {
			source := backup211Fixture(t)
			account := model.Account{ID: uuid.NewString(), UserID: source.user.ID, Name: "Synthetic representation",
				Type: "receivable", InitialBalance: 300, CurrentBalance: 300}
			if err := source.db.Create(&account).Error; err != nil {
				t.Fatal(err)
			}
			loan := model.Lending{ID: uuid.NewString(), UserID: source.user.ID, Type: "lend_out",
				ContactName: "Synthetic historical claim", Principal: 300, CurrentBalance: 300, LendDate: time.Now()}
			if err := source.db.Create(&loan).Error; err != nil {
				t.Fatal(err)
			}
			svc := NewNetWorthService(source.db)
			value, err := svc.GetCurrent(source.user.ID)
			if err != nil || len(value.Candidates) != 1 {
				t.Fatalf("initial sources: %#v %v", value, err)
			}
			item := value.Candidates[0]
			req := NetWorthDecisionRequest{SourceType: item.SourceType, SourceID: item.SourceID,
				SourceRevision: item.SourceRevision, Decision: model.NetWorthInclude}
			if missing == "representation" {
				target := value.RepresentationTargets[0]
				req.Decision, req.RepresentedByType, req.RepresentedByID, req.RepresentedByRevision =
					model.NetWorthRepresented, target.SourceType, target.SourceID, target.Revision
			}
			if _, err := svc.AppendDecision(source.user.ID, req); err != nil {
				t.Fatal(err)
			}
			// Characterize the same missing-source safeguard as NetWorthService:
			// existing history must remain exportable without rebuilding the source.
			var deleted any = &loan
			if missing == "representation" {
				deleted = &account
			}
			if err := source.db.Unscoped().Delete(deleted).Error; err != nil {
				t.Fatal(err)
			}
			before, err := svc.GetCurrent(source.user.ID)
			if err != nil || before.PendingCount != 1 {
				t.Fatalf("missing reference should be pending: %#v %v", before, err)
			}
			backup, err := source.service.CreateBackup(source.user.ID)
			if err != nil {
				t.Fatalf("valid missing-reference history cannot be backed up: %v", err)
			}
			target := backup211Fixture(t)
			other := model.User{Username: "missing-reference-target", PasswordHash: "synthetic"}
			if err := target.db.Create(&other).Error; err != nil {
				t.Fatal(err)
			}
			if err := target.service.RestoreBackup(other.ID, writeBackupFile(t, backup)); err != nil {
				t.Fatal(err)
			}
			after, err := NewNetWorthService(target.db).GetCurrent(other.ID)
			if err != nil || after.PendingCount != 1 || after.Coverage != "pending" || after.ExtendedNetWorth != nil ||
				after.ConfirmedReceivable != 0 || after.ConfirmedNetWorth != before.ConfirmedNetWorth {
				t.Fatalf("missing history became confirmed or complete: %#v %v", after, err)
			}
			var decisions []model.NetWorthDecision
			if err := target.db.Find(&decisions).Error; err != nil || len(decisions) != 1 ||
				decisions[0].SourceRevision != req.SourceRevision || decisions[0].RepresentedByRevision != req.RepresentedByRevision {
				t.Fatalf("missing-reference history was discarded or regenerated: %#v %v", decisions, err)
			}
			collision := backup211Fixture(t)
			foreign := model.User{Username: "missing-reference-foreign", PasswordHash: "synthetic"}
			if err := collision.db.Create(&foreign).Error; err != nil {
				t.Fatal(err)
			}
			if missing == "source" {
				loan.UserID = foreign.ID
				deleted = &loan
			} else {
				account.UserID = foreign.ID
				deleted = &account
			}
			if err := collision.db.Create(deleted).Error; err != nil {
				t.Fatal(err)
			}
			beforeCollision, err := collision.service.CreateBackup(collision.user.ID)
			if err != nil {
				t.Fatal(err)
			}
			if err := collision.service.RestoreBackup(collision.user.ID, writeBackupFile(t, backup)); !errors.Is(err, ErrInvalidBackupFormat) {
				t.Errorf("missing historical reference borrowed another owner's identity: %v", err)
			}
			afterCollision, err := collision.service.CreateBackup(collision.user.ID)
			if err != nil {
				t.Fatal(err)
			}
			afterCollision.ExportedAt = beforeCollision.ExportedAt
			if !reflect.DeepEqual(beforeCollision, afterCollision) {
				t.Fatal("foreign historical reference changed target data")
			}
		})
	}
}

func TestBackup211RejectsOtherOwnerFactIDCollisionsBeforeReplacingTarget(t *testing.T) {
	original := backup211CompletePayload(t)
	var backup FullBackupData
	if err := json.Unmarshal(original, &backup); err != nil {
		t.Fatal(err)
	}
	for _, collection := range []string{"budget_revisions", "net_worth_decisions"} {
		t.Run(collection, func(t *testing.T) {
			target := backup211Fixture(t)
			seedBackup211BudgetRevisions(t, target)
			seedBackup211NetWorthDecisions(t, target)
			other := model.User{Username: "fact-collision-owner", PasswordHash: "synthetic"}
			if err := target.db.Create(&other).Error; err != nil {
				t.Fatal(err)
			}
			var colliding any
			if collection == "budget_revisions" {
				row := backup.BudgetRevisions[0]
				row.UserID = other.ID
				colliding = &row
			} else {
				row := backup.NetWorthDecisions[0]
				row.UserID = other.ID
				colliding = &row
			}
			if err := target.db.Create(colliding).Error; err != nil {
				t.Fatal(err)
			}
			before, err := target.service.CreateBackup(target.user.ID)
			if err != nil {
				t.Fatal(err)
			}
			if err := target.service.RestoreBackup(target.user.ID, writeRawBackupFile(t, original)); !errors.Is(err, ErrInvalidBackupFormat) {
				t.Errorf("foreign fact ID was accepted: %v", err)
			}
			after, err := target.service.CreateBackup(target.user.ID)
			if err != nil {
				t.Fatal(err)
			}
			after.ExportedAt = before.ExportedAt
			if !reflect.DeepEqual(before, after) {
				t.Fatal("ID collision changed target facts")
			}
			var count int64
			if err := target.db.Table(collection).Where("user_id = ?", other.ID).Count(&count).Error; err != nil || count != 1 {
				t.Fatalf("collision changed foreign facts: count=%d err=%v", count, err)
			}
		})
	}
}

func TestBackup211NewFactsShareTheFinancialReadSnapshot(t *testing.T) {
	source := backup211Fixture(t)
	budgets := seedBackup211BudgetRevisions(t, source)
	decisions := seedBackup211NetWorthDecisions(t, source)
	var wrote atomic.Bool
	var writeErr error
	const callback = "test:backup211-append-after-accounts-read"
	if err := source.db.Callback().Query().After("gorm:query").Register(callback, func(query *gorm.DB) {
		if query.Statement.Table != "accounts" || !wrote.CompareAndSwap(false, true) {
			return
		}
		writeErr = source.db.Transaction(func(tx *gorm.DB) error {
			budget := budgets[2]
			budget.ID, budget.Revision, budget.EffectiveMonth = uuid.NewString(), 4, "2027-01"
			if err := tx.Create(&budget).Error; err != nil {
				return err
			}
			decision := decisions[2]
			decision.ID, decision.Revision = uuid.NewString(), 4
			return tx.Create(&decision).Error
		})
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = source.db.Callback().Query().Remove(callback) })
	backup, err := source.service.CreateBackup(source.user.ID)
	if err != nil || writeErr != nil || !wrote.Load() {
		t.Fatalf("snapshot=%v concurrent write=%v wrote=%v", err, writeErr, wrote.Load())
	}
	if len(backup.BudgetRevisions) != 3 || len(backup.NetWorthDecisions) != 3 {
		t.Fatalf("new fact collections crossed snapshot boundary: budgets=%d decisions=%d",
			len(backup.BudgetRevisions), len(backup.NetWorthDecisions))
	}
	for _, row := range []any{&model.BudgetRevision{}, &model.NetWorthDecision{}} {
		var count int64
		if err := source.db.Model(row).Where("user_id = ?", source.user.ID).Count(&count).Error; err != nil || count != 4 {
			t.Fatalf("concurrent append did not commit: %T count=%d err=%v", row, count, err)
		}
	}
	target := backup211Fixture(t)
	if err := target.service.RestoreBackup(target.user.ID, writeBackupFile(t, backup)); err != nil {
		t.Fatal(err)
	}
}

func TestBackup211LegacyFinancialReplacementClearsNewFactsWithoutBackfill(t *testing.T) {
	source := backup211Fixture(t)
	seedBackupSpending(t, source)
	backup, err := source.service.CreateBackup(source.user.ID)
	if err != nil || backup.Version != "2.10" {
		t.Fatalf("latest genuine spending backup: version=%v error=%v", backup, err)
	}
	target := backup211Fixture(t)
	seedBackup211BudgetRevisions(t, target)
	seedBackup211NetWorthDecisions(t, target)
	if err := target.service.RestoreBackup(target.user.ID, writeBackupFile(t, backup)); err != nil {
		t.Fatal(err)
	}
	for _, row := range []any{&model.BudgetRevision{}, &model.NetWorthDecision{}} {
		var count int64
		if err := target.db.Model(row).Where("user_id = ?", target.user.ID).Count(&count).Error; err != nil {
			t.Fatal(err)
		}
		if count != 0 {
			t.Errorf("legacy financial replacement retained or fabricated %T: %d", row, count)
		}
	}
	restored, err := target.service.CreateBackup(target.user.ID)
	if err != nil {
		t.Fatal(err)
	}
	if restored.Version != "2.10" {
		t.Errorf("legacy restore generated new facts: version=%s", restored.Version)
	}
}

func TestBackup211OldFormatsReplaceNewFactsWithoutInventingHistory(t *testing.T) {
	for _, version := range []string{"2.1", "2.2", "2.3", "2.4", "2.5", "2.6", "2.7", "2.8", "2.9", "2.10"} {
		t.Run(version, func(t *testing.T) {
			data := backup211LegacyWire(t, version)
			target := backup211Fixture(t)
			seedBackup211BudgetRevisions(t, target)
			seedBackup211NetWorthDecisions(t, target)
			if err := target.service.RestoreBackup(target.user.ID, writeRawBackupFile(t, data)); err != nil {
				t.Fatal(err)
			}
			for _, row := range []any{&model.BudgetRevision{}, &model.NetWorthDecision{}} {
				var count int64
				if err := target.db.Model(row).Where("user_id = ?", target.user.ID).Count(&count).Error; err != nil || count != 0 {
					t.Fatalf("old %s restore kept or fabricated %T history: count=%d err=%v", version, row, count, err)
				}
			}
			value, err := NewNetWorthService(target.db).GetCurrent(target.user.ID)
			if err != nil || value.AccountNetAssets != 41 || value.ConfirmedNetWorth != 41 || value.PendingCount != 0 {
				t.Fatalf("old-format restore inherited target declarations: %#v %v", value, err)
			}
		})
	}
}

func backup211CompletePayload(t *testing.T) []byte {
	t.Helper()
	source := backup211Fixture(t)
	seedBackup211BudgetRevisions(t, source)
	seedBackup211NetWorthDecisions(t, source)
	backup, err := source.service.CreateBackup(source.user.ID)
	if err != nil {
		t.Fatal(err)
	}
	data, err := json.Marshal(backup)
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func backup211RewriteRow(t *testing.T, original []byte, collection string, index int, change func(map[string]json.RawMessage) string) []byte {
	t.Helper()
	var wire map[string]json.RawMessage
	if err := json.Unmarshal(original, &wire); err != nil {
		t.Fatal(err)
	}
	var rows []json.RawMessage
	if err := json.Unmarshal(wire[collection], &rows); err != nil {
		t.Fatal(err)
	}
	var row map[string]json.RawMessage
	if err := json.Unmarshal(rows[index], &row); err != nil {
		t.Fatal(err)
	}
	entries := change(row)
	body, err := json.Marshal(row)
	if err != nil {
		t.Fatal(err)
	}
	if entries == "" {
		rows[index] = body
	} else {
		// Raw entries retain duplicate keys and their order until RestoreBackup.
		rows[index] = json.RawMessage("{" + entries + "," + string(body[1:]))
	}
	wire[collection], err = json.Marshal(rows)
	if err != nil {
		t.Fatal(err)
	}
	result, err := json.Marshal(wire)
	if err != nil {
		t.Fatal(err)
	}
	return result
}

func assertBackup211RejectedWithoutMutation(t *testing.T, data []byte) {
	t.Helper()
	target := backup211Fixture(t)
	seedBackup211BudgetRevisions(t, target)
	seedBackup211NetWorthDecisions(t, target)
	relative := filepath.Join(target.userDirectory(), "transactions", "sentinel", "keep.txt")
	content := []byte("synthetic target attachment")
	writeIntegrityFixture(t, target.uploadPath, relative, content)
	before, err := target.service.CreateBackup(target.user.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err := target.service.RestoreBackup(target.user.ID, writeRawBackupFile(t, data)); !errors.Is(err, ErrInvalidBackupFormat) {
		t.Errorf("malformed 2.11 backup accepted: %v", err)
	}
	after, err := target.service.CreateBackup(target.user.ID)
	if err != nil {
		t.Fatal(err)
	}
	after.ExportedAt = before.ExportedAt
	if !reflect.DeepEqual(before, after) {
		t.Error("invalid input changed financial facts, profile or attachment snapshot")
	}
	got, err := os.ReadFile(filepath.Join(target.uploadPath, relative))
	if err != nil || string(got) != string(content) {
		t.Errorf("invalid input changed attachment bytes: %q %v", got, err)
	}
	assertNoAttachmentRestoreArtifacts(t, target.uploadPath)
}

func TestBackup211StrictRowsRejectAliasesDuplicatesMissingAndRoundedMoney(t *testing.T) {
	original := backup211CompletePayload(t)
	for _, collection := range []struct {
		name   string
		fields []string
	}{
		{"budget_revisions", []string{"id", "user_id", "budget_id", "revision", "effective_month", "legacy_trial_month", "amount", "alert_threshold", "is_active", "created_at"}},
		{"net_worth_decisions", []string{"id", "user_id", "source_type", "source_id", "revision", "source_revision", "decision", "represented_by_type", "represented_by_id", "represented_by_revision", "created_at"}},
	} {
		for _, field := range collection.fields {
			for _, variant := range []string{"uppercase", "canonical_then_alias", "alias_then_canonical", "duplicate", "missing", "null"} {
				t.Run(collection.name+"/"+field+"/"+variant, func(t *testing.T) {
					data := backup211RewriteRow(t, original, collection.name, 0, func(row map[string]json.RawMessage) string {
						value := row[field]
						delete(row, field)
						canonical := fmt.Sprintf("%q:%s", field, value)
						alias := fmt.Sprintf("%q:%s", strings.ToUpper(field), value)
						switch variant {
						case "uppercase":
							return alias
						case "canonical_then_alias":
							return canonical + "," + alias
						case "alias_then_canonical":
							return alias + "," + canonical
						case "duplicate":
							return canonical + "," + canonical
						case "null":
							return fmt.Sprintf("%q:null", field)
						default:
							return ""
						}
					})
					assertBackup211RejectedWithoutMutation(t, data)
				})
			}
		}
		t.Run(collection.name+"/unknown_field", func(t *testing.T) {
			data := backup211RewriteRow(t, original, collection.name, 0, func(row map[string]json.RawMessage) string {
				return `"unrecognized_rule":{"do_not_discard":true}`
			})
			assertBackup211RejectedWithoutMutation(t, data)
		})
	}
	for _, c := range []struct {
		name   string
		index  int
		amount string
	}{
		{"positive_subcent", 0, "1000.001"}, {"negative_subcent", 2, "-0.004"},
	} {
		t.Run(c.name, func(t *testing.T) {
			data := backup211RewriteRow(t, original, "budget_revisions", c.index, func(row map[string]json.RawMessage) string {
				delete(row, "amount")
				return `"amount":` + c.amount
			})
			assertBackup211RejectedWithoutMutation(t, data)
		})
	}
}

func TestBackup211CombinedEvidenceAndCrossUserPaymentReplay(t *testing.T) {
	testBackupSpendingCombinedEvidenceAndCrossUserPaymentReplay(t, true)
}

func TestBackup211AttachmentsCrossUserRestoreKeepsPolicyAndReplay(t *testing.T) {
	testBackupSpendingAttachmentsCrossUserRestoreKeepsPolicyAndReplay(t, true)
}

func TestBackup211RejectsBrokenHistoryOwnershipAndReferences(t *testing.T) {
	original := backup211CompletePayload(t)
	for _, c := range []struct {
		name, collection, field, value string
		index                          int
	}{
		{"budget_gap", "budget_revisions", "revision", "4", 1},
		{"budget_duplicate_revision", "budget_revisions", "revision", "1", 1},
		{"budget_missing_parent", "budget_revisions", "budget_id", `"missing-budget"`, 0},
		{"budget_other_owner", "budget_revisions", "user_id", "999", 0},
		{"budget_negative", "budget_revisions", "amount", "-1", 0},
		{"budget_active_zero", "budget_revisions", "amount", "0", 1},
		{"budget_bad_month", "budget_revisions", "effective_month", `"2026-1"`, 0},
		{"budget_bad_threshold", "budget_revisions", "alert_threshold", "101", 0},
		{"budget_zero_threshold", "budget_revisions", "alert_threshold", "0", 0},
		{"budget_trial_wrong_month", "budget_revisions", "legacy_trial_month", `"2026-08"`, 0},
		{"budget_trial_bad_month", "budget_revisions", "legacy_trial_month", `"2026-1"`, 0},
		{"budget_trial_later_revision", "budget_revisions", "legacy_trial_month", `"2026-10"`, 1},
		{"decision_gap", "net_worth_decisions", "revision", "4", 1},
		{"decision_duplicate_revision", "net_worth_decisions", "revision", "1", 1},
		{"decision_other_owner", "net_worth_decisions", "user_id", "999", 0},
		{"decision_blank_source", "net_worth_decisions", "source_id", `""`, 0},
		{"decision_unknown_source_type", "net_worth_decisions", "source_type", `"inventory"`, 0},
		{"decision_unknown_mode", "net_worth_decisions", "decision", `"automatic"`, 0},
		{"decision_bad_source_hash", "net_worth_decisions", "source_revision", `"bad-hash"`, 0},
		{"decision_unexpected_representation", "net_worth_decisions", "represented_by_id", `"unexpected"`, 0},
		{"decision_blank_representation", "net_worth_decisions", "represented_by_id", `""`, 1},
		{"decision_unknown_representation_type", "net_worth_decisions", "represented_by_type", `"inventory"`, 1},
		{"decision_bad_target_hash", "net_worth_decisions", "represented_by_revision", `"bad-hash"`, 1},
	} {
		t.Run(c.name, func(t *testing.T) {
			data := backup211RewriteRow(t, original, c.collection, c.index, func(row map[string]json.RawMessage) string {
				row[c.field] = json.RawMessage(c.value)
				return ""
			})
			assertBackup211RejectedWithoutMutation(t, data)
		})
	}
}

func TestBackup211EnvelopeCompletenessAndVersionCannotDiscardFacts(t *testing.T) {
	original := backup211CompletePayload(t)
	for _, field := range []string{"budget_revisions", "net_worth_decisions"} {
		for _, variant := range []string{"missing", "null", "uppercase", "duplicate"} {
			t.Run(field+"/"+variant, func(t *testing.T) {
				var wire map[string]json.RawMessage
				if err := json.Unmarshal(original, &wire); err != nil {
					t.Fatal(err)
				}
				switch variant {
				case "missing":
					delete(wire, field)
				case "null":
					wire[field] = json.RawMessage("null")
				case "uppercase":
					wire[strings.ToUpper(field)] = wire[field]
					delete(wire, field)
				}
				body, err := json.Marshal(wire)
				if err != nil {
					t.Fatal(err)
				}
				if variant == "duplicate" {
					body = []byte(fmt.Sprintf("{%q:[],%s", field, body[1:]))
				}
				assertBackup211RejectedWithoutMutation(t, body)
			})
		}
	}
	for _, version := range []string{"2.8", "2.9", "2.10", "2.12"} {
		t.Run("label/"+version, func(t *testing.T) {
			var wire map[string]json.RawMessage
			if err := json.Unmarshal(original, &wire); err != nil {
				t.Fatal(err)
			}
			wire["version"] = json.RawMessage(fmt.Sprintf("%q", version))
			body, err := json.Marshal(wire)
			if err != nil {
				t.Fatal(err)
			}
			assertBackup211RejectedWithoutMutation(t, body)
		})
	}
	var backup FullBackupData
	if err := json.Unmarshal(original, &backup); err != nil {
		t.Fatal(err)
	}
	for _, version := range []string{"2.8", "2.9", "2.10", "2.12"} {
		backup.Version = version
		if _, err := json.Marshal(backup); !errors.Is(err, ErrInvalidBackupFormat) {
			t.Errorf("export allowed lossy or unknown version %s: %v", version, err)
		}
	}
}

func TestBackup211RestoreFailureRollsBackNewFactsLedgerAndFiles(t *testing.T) {
	data := backup211CompletePayload(t)
	target := backup211Fixture(t)
	seedBackup211BudgetRevisions(t, target)
	seedBackup211NetWorthDecisions(t, target)
	relative := filepath.Join(target.userDirectory(), "transactions", "sentinel", "keep.txt")
	content := []byte("synthetic attachment survives transaction rollback")
	writeIntegrityFixture(t, target.uploadPath, relative, content)
	before, err := target.service.CreateBackup(target.user.ID)
	if err != nil {
		t.Fatal(err)
	}
	injected := errors.New("injected failure after budget revisions were restored")
	const callback = "test:backup211-fail-decision-insertion"
	if err := target.db.Callback().Create().Before("gorm:create").Register(callback, func(tx *gorm.DB) {
		if tx.Statement.Table == "net_worth_decisions" {
			tx.AddError(injected)
		}
	}); err != nil {
		t.Fatal(err)
	}
	err = target.service.RestoreBackup(target.user.ID, writeRawBackupFile(t, data))
	_ = target.db.Callback().Create().Remove(callback)
	if !errors.Is(err, injected) {
		t.Fatalf("did not reach injected restore failure: %v", err)
	}
	after, err := target.service.CreateBackup(target.user.ID)
	if err != nil {
		t.Fatal(err)
	}
	after.ExportedAt = before.ExportedAt
	if !reflect.DeepEqual(before, after) {
		t.Fatal("restore failure left replaced ledger, new facts, profile or attachments")
	}
	got, err := os.ReadFile(filepath.Join(target.uploadPath, relative))
	if err != nil || string(got) != string(content) {
		t.Fatalf("restore failure changed attachment bytes: %q %v", got, err)
	}
	assertNoAttachmentRestoreArtifacts(t, target.uploadPath)
}

func TestBackup211BudgetAmountRequiresLosslessPersistedCents(t *testing.T) {
	original := backup211CompletePayload(t)
	var source FullBackupData
	if err := json.Unmarshal(original, &source); err != nil {
		t.Fatal(err)
	}
	revisionID := source.BudgetRevisions[0].ID
	for _, c := range []struct {
		name, raw string
		wantCents int64
		accept    bool
	}{
		{"ordinary", "1000.01", 100001, true},
		{"explicit_zero", "0.00", 0, true},
		{"one_cent", "0.01", 1, true},
		{"trailing_zero_precision", "1000.0100", 100001, true},
		{"previous_inexact_boundary", "45035996273704.95", 4503599627370495, false},
		{"silent_one_cent_increase", "70368744177664.01", 7036874417766401, false},
		{"exact_large_whole", "70368744177664.00", 7036874417766400, true},
		{"exact_large_neighbor", "70368744177664.02", 7036874417766402, true},
		{"maximum_supported_cents", "90071992547409.91", 9007199254740991, true},
	} {
		t.Run(c.name, func(t *testing.T) {
			payload := backup211RewriteRow(t, original, "budget_revisions", 0, func(row map[string]json.RawMessage) string {
				row["amount"] = json.RawMessage(c.raw)
				return ""
			})
			target := backup211Fixture(t)
			sentinel := createAccountForTest(t, target.repos, target.user.ID, 73)
			seedBackup211BudgetRevisions(t, target)
			seedBackup211NetWorthDecisions(t, target)
			relative := filepath.Join(target.userDirectory(), "transactions", "precision-sentinel", "keep.txt")
			content := []byte("precision rejection must preserve target bytes")
			writeIntegrityFixture(t, target.uploadPath, relative, content)
			before, err := target.service.CreateBackup(target.user.ID)
			if err != nil {
				t.Fatal(err)
			}
			err = target.service.RestoreBackup(target.user.ID, writeRawBackupFile(t, payload))
			if c.accept {
				if err != nil {
					t.Fatalf("lossless amount %s rejected: %v", c.raw, err)
				}
				var stored int64
				if err := target.db.Table("budget_revisions").Select("amount_cents").
					Where("id = ?", revisionID).Row().Scan(&stored); err != nil {
					t.Fatal(err)
				}
				if stored != c.wantCents {
					t.Errorf("accepted raw=%s exact_cents=%d stored_sql_cents=%d", c.raw, c.wantCents, stored)
				}
				return
			}
			if !errors.Is(err, ErrInvalidBackupFormat) {
				var stored int64
				readErr := target.db.Table("budget_revisions").Select("amount_cents").
					Where("id = ?", revisionID).Row().Scan(&stored)
				t.Errorf("lossy raw=%s exact_cents=%d must be rejected; restore=%v stored_sql_cents=%d read=%v",
					c.raw, c.wantCents, err, stored, readErr)
			}
			after, err := target.service.CreateBackup(target.user.ID)
			if err != nil {
				t.Fatal(err)
			}
			after.ExportedAt = before.ExportedAt
			if !reflect.DeepEqual(before, after) {
				t.Error("lossy amount changed the target facts, ledger, profile or attachment snapshot")
			}
			account, err := target.repos.Account.GetByID(sentinel)
			if err != nil || account.CurrentBalance != 73 {
				t.Errorf("lossy amount replaced sentinel account: %#v %v", account, err)
			}
			got, err := os.ReadFile(filepath.Join(target.uploadPath, relative))
			if err != nil || string(got) != string(content) {
				t.Errorf("lossy amount replaced sentinel attachment: %q %v", got, err)
			}
			assertNoAttachmentRestoreArtifacts(t, target.uploadPath)
		})
	}
}
