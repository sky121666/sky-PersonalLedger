package service

import (
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
	"gorm.io/gorm"
)

func TestNetWorthCrossUserBackupRestorePreservesConfirmedEconomicState(t *testing.T) {
	source := newBackupIntegrityFixture(t)
	svc := NewNetWorthService(source.db)
	account := model.Account{ID: uuid.NewString(), UserID: source.user.ID, Name: "Receivable fixture",
		Type: "receivable", InitialBalance: 300, CurrentBalance: 300}
	cash := model.Account{ID: uuid.NewString(), UserID: source.user.ID, Name: "Cash fixture",
		Type: "cash", InitialBalance: 1000, CurrentBalance: 1000}
	if err := source.db.Create(&[]model.Account{account, cash}).Error; err != nil {
		t.Fatal(err)
	}
	included := netWorthLending(t, source.db, source.user.ID, 200, "lend_out")
	represented := netWorthLending(t, source.db, source.user.ID, 300, "lend_out")
	plan, err := NewDebtService(source.db).CreatePlan(source.user.ID, CreateDebtPlanRequest{
		Name: "Standalone fixture", Scope: "standalone", OriginalPrincipal: 100,
		OpeningPrincipal: 100, BookedInterest: 5, IdempotencyKey: "net-worth-backup-plan",
	})
	if err != nil {
		t.Fatal(err)
	}
	balance := money.Amount(80)
	principal := money.Amount(80)
	reminder := model.Reminder{ID: uuid.NewString(), UserID: source.user.ID, Name: "Legacy reminder fixture",
		PaymentDay: 10, Principal: &principal, CurrentBalance: &balance}
	if err := source.db.Create(&reminder).Error; err != nil {
		t.Fatal(err)
	}
	value := currentNetWorth(t, svc, source.user.ID)
	for _, id := range []string{included.ID, plan.ID, reminder.ID} {
		value = decideNetWorth(t, svc, source.user.ID, candidateFor(t, value, id), model.NetWorthInclude)
	}
	item := candidateFor(t, value, represented.ID)
	var target NetWorthTarget
	for _, row := range value.RepresentationTargets {
		if row.SourceType == model.NetWorthSourceAccount && row.SourceID == account.ID {
			target = row
		}
	}
	before, err := svc.AppendDecision(source.user.ID, NetWorthDecisionRequest{
		SourceType: item.SourceType, SourceID: item.SourceID, SourceRevision: item.SourceRevision,
		Decision: model.NetWorthRepresented, RepresentedByType: target.SourceType,
		RepresentedByID: target.SourceID, RepresentedByRevision: target.Revision,
	})
	if err != nil || before.ExtendedNetWorth == nil || *before.ExtendedNetWorth != 1315 {
		t.Fatalf("source confirmation: value=%+v err=%v", before, err)
	}
	backup, err := source.service.CreateBackup(source.user.ID)
	if err != nil {
		t.Fatal(err)
	}
	targetDB := newBackupIntegrityFixture(t)
	owner := model.User{Username: "net-worth-cross-owner", PasswordHash: "synthetic"}
	if err := targetDB.db.Create(&owner).Error; err != nil {
		t.Fatal(err)
	}
	if owner.ID == source.user.ID {
		t.Fatal("fixture did not actually rebind the owner")
	}
	if err := targetDB.service.RestoreBackup(owner.ID, writeBackupFile(t, backup)); err != nil {
		t.Fatal(err)
	}
	after := currentNetWorth(t, NewNetWorthService(targetDB.db), owner.ID)
	if after.ExtendedNetWorth == nil || *after.ExtendedNetWorth != 1315 || after.PendingCount != 0 {
		t.Fatalf("owner-only restore invalidated confirmations: %+v", after)
	}
	for _, previous := range before.Candidates {
		restored := candidateFor(t, after, previous.SourceID)
		if restored.SourceRevision != previous.SourceRevision || restored.Decision != previous.Decision {
			t.Fatalf("economic fingerprint changed on owner remap: before=%+v after=%+v", previous, restored)
		}
	}
	if err := targetDB.db.Model(&model.DebtPlan{}).Where("id = ? AND user_id = ?", plan.ID, owner.ID).
		Updates(map[string]any{"principal_balance_cents": 9000, "version": gorm.Expr("version + 1"), "updated_at": time.Now()}).Error; err != nil {
		t.Fatal(err)
	}
	after = currentNetWorth(t, NewNetWorthService(targetDB.db), owner.ID)
	if after.PendingCount != 1 || after.ExtendedNetWorth != nil {
		t.Fatalf("restored source balance/revision stopped invalidating confirmations: %+v", after)
	}
}
