package service

import (
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
	"gorm.io/gorm"
)

func newNetWorthFixture(t *testing.T) (*NetWorthService, *gorm.DB, uint) {
	t.Helper()
	_, repos, owner := newTransactionTestService(t)
	db := repos.Transaction.DB()
	if err := db.AutoMigrate(&model.NetWorthDecision{}); err != nil {
		t.Fatal(err)
	}
	return NewNetWorthService(db), db, owner
}

func netWorthLending(t *testing.T, db *gorm.DB, owner uint, balance money.Amount, kind string) model.Lending {
	t.Helper()
	row := model.Lending{ID: uuid.NewString(), UserID: owner, Type: kind, ContactName: "Net worth fixture",
		Principal: balance, CurrentBalance: balance, LendDate: time.Now()}
	if err := db.Create(&row).Error; err != nil {
		t.Fatal(err)
	}
	return row
}

func currentNetWorth(t *testing.T, svc *NetWorthService, owner uint) *NetWorthResponse {
	t.Helper()
	value, err := svc.GetCurrent(owner)
	if err != nil || value == nil {
		t.Fatalf("get current net worth: value=%v err=%v", value, err)
	}
	return value
}

func candidateFor(t *testing.T, value *NetWorthResponse, id string) NetWorthCandidate {
	t.Helper()
	for _, item := range value.Candidates {
		if item.SourceID == id {
			return item
		}
	}
	t.Fatalf("candidate %s missing from %+v", id, value.Candidates)
	return NetWorthCandidate{}
}

func decideNetWorth(t *testing.T, svc *NetWorthService, owner uint, item NetWorthCandidate, decision string) *NetWorthResponse {
	t.Helper()
	value, err := svc.AppendDecision(owner, NetWorthDecisionRequest{
		SourceType: item.SourceType, SourceID: item.SourceID, SourceRevision: item.SourceRevision,
		ExpectedRevision: item.DecisionRevision, Decision: decision,
	})
	if err != nil {
		t.Fatalf("append %s: %v", decision, err)
	}
	return value
}

func TestNetWorthPendingDoesNotPretendUnknownIsZero(t *testing.T) {
	svc, db, owner := newNetWorthFixture(t)
	account := model.Account{ID: uuid.NewString(), UserID: owner, Name: "Cash", Type: "cash", CurrentBalance: 700}
	if err := db.Create(&account).Error; err != nil {
		t.Fatal(err)
	}
	loan := netWorthLending(t, db, owner, 300, "lend_out")
	if err := db.Model(&loan).Update("account_id", account.ID).Error; err != nil {
		t.Fatal(err)
	}
	reminder := model.Reminder{ID: uuid.NewString(), UserID: owner, Name: "Unknown principal", PaymentDay: 10}
	if err := db.Create(&reminder).Error; err != nil {
		t.Fatal(err)
	}
	value := currentNetWorth(t, svc, owner)
	if value.AccountNetAssets != 700 || value.ConfirmedNetWorth != 700 || value.PendingCount != 2 ||
		value.ExtendedNetWorth != nil || value.Coverage != "pending" {
		t.Fatalf("pending amounts were silently counted or completed: %+v", value)
	}
	if candidateFor(t, value, reminder.ID).Amount != nil {
		t.Fatal("unknown reminder balance became a numeric zero")
	}
	value = decideNetWorth(t, svc, owner, candidateFor(t, value, loan.ID), model.NetWorthInclude)
	if value.ConfirmedReceivable != 300 || value.ConfirmedNetWorth != 1000 || value.ExtendedNetWorth != nil {
		t.Fatalf("explicit receivable not counted separately from funding account: %+v", value)
	}
	_, err := svc.AppendDecision(owner, NetWorthDecisionRequest{
		SourceType: model.NetWorthSourceReminder, SourceID: reminder.ID,
		SourceRevision: candidateFor(t, value, reminder.ID).SourceRevision, Decision: model.NetWorthInclude,
	})
	if !errors.Is(err, ErrNetWorthInvalid) {
		t.Fatalf("unknown balance inclusion error = %v", err)
	}
}

func TestNetWorthExplicitRepresentationCountsEconomicBalanceOnce(t *testing.T) {
	svc, db, owner := newNetWorthFixture(t)
	account := model.Account{ID: uuid.NewString(), UserID: owner, Name: "Receivable account", Type: "receivable", CurrentBalance: 300}
	if err := db.Create(&account).Error; err != nil {
		t.Fatal(err)
	}
	loan := netWorthLending(t, db, owner, 300, "lend_out")
	value := currentNetWorth(t, svc, owner)
	if len(value.RepresentationTargets) != 1 {
		t.Fatalf("account target missing: %+v", value.RepresentationTargets)
	}
	item := candidateFor(t, value, loan.ID)
	target := value.RepresentationTargets[0]
	req := NetWorthDecisionRequest{
		SourceType: item.SourceType, SourceID: item.SourceID, SourceRevision: item.SourceRevision,
		Decision: model.NetWorthRepresented, RepresentedByType: target.SourceType,
		RepresentedByID: target.SourceID, RepresentedByRevision: target.Revision,
	}
	value, err := svc.AppendDecision(owner, req)
	if err != nil {
		t.Fatal(err)
	}
	if value.Coverage != "complete" || value.ConfirmedNetWorth != 300 || value.ExtendedNetWorth == nil || *value.ExtendedNetWorth != 300 {
		t.Fatalf("representation double-counted account or lost coverage: %+v", value)
	}
	if _, err := svc.AppendDecision(owner, req); err != nil {
		t.Fatalf("same-revision retry was not idempotent: %v", err)
	}
	var count int64
	db.Model(&model.NetWorthDecision{}).Count(&count)
	if count != 1 {
		t.Fatalf("same command appended twice: %d", count)
	}
	if err := db.Model(&account).Update("current_balance_cents", 25000).Error; err != nil {
		t.Fatal(err)
	}
	value = currentNetWorth(t, svc, owner)
	if value.PendingCount != 1 || value.ExtendedNetWorth != nil {
		t.Fatalf("changed representation target stayed silently confirmed: %+v", value)
	}
}

func TestNetWorthSourceCASAndAppendOnlyDecisionHistory(t *testing.T) {
	svc, db, owner := newNetWorthFixture(t)
	loan := netWorthLending(t, db, owner, 300, "borrow_in")
	first := candidateFor(t, currentNetWorth(t, svc, owner), loan.ID)
	value := decideNetWorth(t, svc, owner, first, model.NetWorthInclude)
	if value.ExtendedNetWorth == nil || *value.ExtendedNetWorth != -300 {
		t.Fatalf("confirmed liability sign = %+v", value)
	}
	if err := db.Model(&loan).Update("current_balance_cents", 20000).Error; err != nil {
		t.Fatal(err)
	}
	value = currentNetWorth(t, svc, owner)
	if value.PendingCount != 1 || value.ConfirmedPayable != 0 || value.ExtendedNetWorth != nil {
		t.Fatalf("stale source declaration was still used: %+v", value)
	}
	if _, err := svc.AppendDecision(owner, NetWorthDecisionRequest{
		SourceType: first.SourceType, SourceID: first.SourceID, SourceRevision: first.SourceRevision,
		ExpectedRevision: 1, Decision: model.NetWorthInclude,
	}); !errors.Is(err, ErrNetWorthConflict) {
		t.Fatalf("stale source request error = %v", err)
	}
	value = decideNetWorth(t, svc, owner, candidateFor(t, value, loan.ID), model.NetWorthInclude)
	value = decideNetWorth(t, svc, owner, candidateFor(t, value, loan.ID), model.NetWorthPending)
	var history []model.NetWorthDecision
	if err := db.Order("revision").Find(&history).Error; err != nil {
		t.Fatal(err)
	}
	if len(history) != 3 || history[0].Revision != 1 || history[0].Decision != model.NetWorthInclude ||
		history[2].Revision != 3 || value.PendingCount != 1 {
		t.Fatalf("decision history overwritten: %+v", history)
	}
}

func TestNetWorthAccountComponentsAndLegacyDeletedBalances(t *testing.T) {
	svc, db, owner := newNetWorthFixture(t)
	account := model.Account{ID: uuid.NewString(), UserID: owner, Name: "Managed", Type: "credit", CurrentBalance: -20, IsArchived: true}
	if err := db.Create(&account).Error; err != nil {
		t.Fatal(err)
	}
	estimated := money.Amount(999)
	plans := []model.DebtPlan{
		{ID: uuid.NewString(), UserID: owner, AccountID: &account.ID, Name: "Account component", OriginalPrincipal: 300, OpeningPrincipal: 300, PrincipalBalance: 300, Status: "active"},
		{ID: uuid.NewString(), UserID: owner, Name: "Standalone", OriginalPrincipal: 100, OpeningPrincipal: 100, PrincipalBalance: 100, InterestBalance: 5, EstimatedInterest: &estimated, Status: "active"},
	}
	if err := db.Create(&plans).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.Reminder{ID: uuid.NewString(), UserID: owner, AccountID: &account.ID, Name: "Linked reminder", PaymentDay: 2}).Error; err != nil {
		t.Fatal(err)
	}
	legacy := netWorthLending(t, db, owner, 200, "borrow_in")
	if err := db.Delete(&legacy).Error; err != nil {
		t.Fatal(err)
	}
	netWorthLending(t, db, owner+99, 8000, "lend_out")
	value := currentNetWorth(t, svc, owner)
	if value.AccountAssets != 20 || value.AccountComponentCount != 2 || len(value.Candidates) != 2 {
		t.Fatalf("decompositions/archived credit/owner isolation wrong: %+v", value)
	}
	if !candidateFor(t, value, legacy.ID).Deleted {
		t.Fatal("legacy deleted debt silently disappeared")
	}
	value = decideNetWorth(t, svc, owner, candidateFor(t, value, plans[1].ID), model.NetWorthInclude)
	if value.ConfirmedNetWorth != -85 || value.ConfirmedPayable != 105 || value.ExtendedNetWorth != nil {
		t.Fatalf("standalone principal/booked interest or pending coverage wrong: %+v", value)
	}
}

func TestNetWorthRejectsPendingCrossUserAndCyclicRepresentation(t *testing.T) {
	svc, db, owner := newNetWorthFixture(t)
	a := netWorthLending(t, db, owner, 300, "lend_out")
	b := netWorthLending(t, db, owner, 300, "lend_out")
	foreign := netWorthLending(t, db, owner+1, 300, "lend_out")
	value := currentNetWorth(t, svc, owner)
	item := candidateFor(t, value, a.ID)
	for _, target := range []string{a.ID, b.ID, foreign.ID} {
		if _, err := svc.AppendDecision(owner, NetWorthDecisionRequest{
			SourceType: item.SourceType, SourceID: item.SourceID, SourceRevision: item.SourceRevision,
			Decision: model.NetWorthRepresented, RepresentedByType: model.NetWorthSourceLending,
			RepresentedByID: target, RepresentedByRevision: item.SourceRevision,
		}); !errors.Is(err, ErrNetWorthInvalid) {
			t.Fatalf("invalid representation target %s: %v", target, err)
		}
	}
}

func TestNetWorthConcurrentDeclarationsHaveOneWinner(t *testing.T) {
	svc, db, owner := newNetWorthFixture(t)
	row := netWorthLending(t, db, owner, 300, "lend_out")
	item := candidateFor(t, currentNetWorth(t, svc, owner), row.ID)
	requests := []NetWorthDecisionRequest{
		{SourceType: item.SourceType, SourceID: item.SourceID, SourceRevision: item.SourceRevision, Decision: model.NetWorthInclude},
		{SourceType: item.SourceType, SourceID: item.SourceID, SourceRevision: item.SourceRevision, Decision: model.NetWorthPending},
	}
	var wg sync.WaitGroup
	results := make(chan error, 2)
	for _, req := range requests {
		wg.Add(1)
		go func(req NetWorthDecisionRequest) {
			defer wg.Done()
			_, err := svc.AppendDecision(owner, req)
			results <- err
		}(req)
	}
	wg.Wait()
	close(results)
	success, conflict := 0, 0
	for err := range results {
		if err == nil {
			success++
		} else if errors.Is(err, ErrNetWorthConflict) {
			conflict++
		} else {
			t.Fatal(err)
		}
	}
	if success != 1 || conflict != 1 {
		t.Fatalf("CAS winners=%d conflicts=%d", success, conflict)
	}
}

func TestNetWorthReadsAccountsAndSourcesFromOneSnapshot(t *testing.T) {
	svc, db, owner := newNetWorthFixture(t)
	account := model.Account{ID: uuid.NewString(), UserID: owner, Name: "Snapshot cash", Type: "cash", CurrentBalance: 700}
	if err := db.Create(&account).Error; err != nil {
		t.Fatal(err)
	}
	loan := netWorthLending(t, db, owner, 300, "lend_out")
	var once sync.Once
	var writeErr error
	const callback = "net_worth_snapshot_test"
	if err := db.Callback().Query().After("gorm:query").Register(callback, func(query *gorm.DB) {
		if query.Statement.Table != "accounts" {
			return
		}
		once.Do(func() {
			writeErr = db.Transaction(func(writer *gorm.DB) error {
				if err := writer.Model(&account).Update("current_balance_cents", 90000).Error; err != nil {
					return err
				}
				return writer.Model(&loan).Update("current_balance_cents", 10000).Error
			})
		})
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Callback().Query().Remove(callback) })
	value := currentNetWorth(t, svc, owner)
	if writeErr != nil {
		t.Fatalf("concurrent fixture writer: %v", writeErr)
	}
	amount := candidateFor(t, value, loan.ID).Amount
	if value.AccountNetAssets != 700 || amount == nil || *amount != 300 {
		t.Fatalf("mixed financial snapshots: %+v amount=%v", value, amount)
	}
	value = currentNetWorth(t, svc, owner)
	amount = candidateFor(t, value, loan.ID).Amount
	if value.AccountNetAssets != 900 || amount == nil || *amount != 100 {
		t.Fatalf("writer did not actually commit during snapshot: %+v", value)
	}
}

func TestNetWorthIncludedCanonicalSourceInvalidatesDependantsOnReset(t *testing.T) {
	svc, db, owner := newNetWorthFixture(t)
	first := netWorthLending(t, db, owner, 300, "borrow_in")
	second := netWorthLending(t, db, owner, 300, "borrow_in")
	value := currentNetWorth(t, svc, owner)
	value = decideNetWorth(t, svc, owner, candidateFor(t, value, first.ID), model.NetWorthInclude)
	item := candidateFor(t, value, second.ID)
	canonical := candidateFor(t, value, first.ID)
	value, err := svc.AppendDecision(owner, NetWorthDecisionRequest{
		SourceType: item.SourceType, SourceID: item.SourceID, SourceRevision: item.SourceRevision,
		Decision: model.NetWorthRepresented, RepresentedByType: canonical.SourceType,
		RepresentedByID: canonical.SourceID, RepresentedByRevision: canonical.RepresentationRevision,
	})
	if err != nil {
		t.Fatal(err)
	}
	if value.ExtendedNetWorth == nil || *value.ExtendedNetWorth != -300 {
		t.Fatalf("two representations of one debt counted twice: %+v", value)
	}
	value = decideNetWorth(t, svc, owner, candidateFor(t, value, first.ID), model.NetWorthPending)
	if value.PendingCount != 2 || value.ExtendedNetWorth != nil || value.ConfirmedPayable != 0 {
		t.Fatalf("canonical reset hid a dependent debt: %+v", value)
	}
}

func TestNetWorthMissingConfirmedSourceRemainsUnknownInsteadOfCompletingCoverage(t *testing.T) {
	svc, db, owner := newNetWorthFixture(t)
	plan := model.DebtPlan{ID: uuid.NewString(), UserID: owner, Name: "Missing source fixture",
		OriginalPrincipal: 100, OpeningPrincipal: 100, PrincipalBalance: 100, Status: "active"}
	if err := db.Create(&plan).Error; err != nil {
		t.Fatal(err)
	}
	value := currentNetWorth(t, svc, owner)
	decideNetWorth(t, svc, owner, candidateFor(t, value, plan.ID), model.NetWorthInclude)
	if err := db.Delete(&plan).Error; err != nil {
		t.Fatal(err)
	}
	value = currentNetWorth(t, svc, owner)
	if value.Coverage != "pending" || value.PendingCount != 1 || value.ExtendedNetWorth != nil {
		t.Fatalf("missing confirmed obligation silently became zero: %+v", value)
	}
	item := candidateFor(t, value, plan.ID)
	if item.Amount != nil || item.CanInclude {
		t.Fatalf("missing source was reconstructed from history: %+v", item)
	}
}

func TestNetWorthKnownZeroSourcesDoNotRequireDebtConfirmation(t *testing.T) {
	svc, db, owner := newNetWorthFixture(t)
	netWorthLending(t, db, owner, 0, "lend_out")
	zero := money.Amount(0)
	if err := db.Create(&model.Reminder{ID: uuid.NewString(), UserID: owner, Name: "Zero fixture",
		PaymentDay: 10, CurrentBalance: &zero}).Error; err != nil {
		t.Fatal(err)
	}
	value := currentNetWorth(t, svc, owner)
	if value.PendingCount != 0 || value.ExtendedNetWorth == nil || *value.ExtendedNetWorth != 0 {
		t.Fatalf("known-zero sources forced debt confirmation: %+v", value)
	}
}

func TestNetWorthRejectsAccountSubtotalOverflowBeforeLaterAccount(t *testing.T) {
	for _, kind := range []string{"cash", "credit"} {
		t.Run(kind, func(t *testing.T) {
			svc, db, owner := newNetWorthFixture(t)
			for _, amount := range []money.Amount{60_000_000_000_000, 60_000_000_000_000, 10} {
				account := model.Account{
					ID: uuid.NewString(), UserID: owner, Name: "Overflow fixture",
					Type: kind, CurrentBalance: amount,
				}
				if err := db.Create(&account).Error; err != nil {
					t.Fatal(err)
				}
			}
			value, err := svc.GetCurrent(owner)
			if !errors.Is(err, ErrNetWorthInvalid) || value != nil {
				t.Fatalf("intermediate %s overflow returned a fabricated total: value=%+v err=%v", kind, value, err)
			}
		})
	}
}

func TestNetWorthRejectsConfirmedSubtotalOverflowBeforeLaterSource(t *testing.T) {
	for _, kind := range []string{"lend_out", "borrow_in"} {
		t.Run(kind, func(t *testing.T) {
			svc, db, owner := newNetWorthFixture(t)
			var loans []model.Lending
			for _, amount := range []money.Amount{60_000_000_000_000, 60_000_000_000_000, 10} {
				loans = append(loans, netWorthLending(t, db, owner, amount, kind))
			}
			pending := currentNetWorth(t, svc, owner)
			for _, loan := range loans {
				item := candidateFor(t, pending, loan.ID)
				decision := model.NetWorthDecision{
					ID: uuid.NewString(), UserID: owner, SourceType: item.SourceType,
					SourceID: item.SourceID, SourceRevision: item.SourceRevision,
					Revision: 1, Decision: model.NetWorthInclude, CreatedAt: time.Now().UTC(),
				}
				if err := db.Create(&decision).Error; err != nil {
					t.Fatal(err)
				}
			}
			value, err := svc.GetCurrent(owner)
			if !errors.Is(err, ErrNetWorthInvalid) || value != nil {
				t.Fatalf("intermediate %s overflow returned a fabricated total: value=%+v err=%v", kind, value, err)
			}
		})
	}
}

func TestNetWorthChecksIntermediateConfirmedNetWorth(t *testing.T) {
	for _, c := range []struct {
		name       string
		receivable money.Amount
		payable    money.Amount
		wantError  bool
	}{
		{"overflow_before_subtraction", 60_000_000_000_000, 10, true},
		{"valid_large_total", 10_000_000_000_000, 10_000_000_000_000, false},
	} {
		t.Run(c.name, func(t *testing.T) {
			svc, db, owner := newNetWorthFixture(t)
			account := model.Account{
				ID: uuid.NewString(), UserID: owner, Name: "Large net worth fixture",
				Type: "cash", CurrentBalance: 60_000_000_000_000,
			}
			if err := db.Create(&account).Error; err != nil {
				t.Fatal(err)
			}
			receivable := netWorthLending(t, db, owner, c.receivable, "lend_out")
			payable := netWorthLending(t, db, owner, c.payable, "borrow_in")
			pending := currentNetWorth(t, svc, owner)
			for _, loan := range []model.Lending{receivable, payable} {
				item := candidateFor(t, pending, loan.ID)
				decision := model.NetWorthDecision{
					ID: uuid.NewString(), UserID: owner, SourceType: item.SourceType,
					SourceID: item.SourceID, SourceRevision: item.SourceRevision,
					Revision: 1, Decision: model.NetWorthInclude, CreatedAt: time.Now().UTC(),
				}
				if err := db.Create(&decision).Error; err != nil {
					t.Fatal(err)
				}
			}
			value, err := svc.GetCurrent(owner)
			if c.wantError {
				if !errors.Is(err, ErrNetWorthInvalid) || value != nil {
					t.Fatalf("overflowed addition was hidden by subtraction: value=%+v err=%v", value, err)
				}
				return
			}
			if err != nil || value == nil {
				t.Fatalf("valid large net worth rejected: value=%+v err=%v", value, err)
			}
			if value.AccountNetAssets != 60_000_000_000_000 || value.ConfirmedReceivable != 10_000_000_000_000 ||
				value.ConfirmedPayable != 10_000_000_000_000 || value.ConfirmedNetWorth != 60_000_000_000_000 ||
				value.ExtendedNetWorth == nil || *value.ExtendedNetWorth != 60_000_000_000_000 || value.Coverage != "complete" {
				t.Fatalf("valid large net worth changed: %+v", value)
			}
		})
	}
}
