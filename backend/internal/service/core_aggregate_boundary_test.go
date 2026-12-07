package service

import (
	"errors"
	"reflect"
	"testing"

	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
)

func TestCoreAccountSummaryRejectsLostLastCent(t *testing.T) {
	for _, raw := range []bool{false, true} {
		t.Run(map[bool]string{false: "subtotal", true: "stored-source"}[raw], func(t *testing.T) {
			_, repos, owner := newTransactionTestService(t)
			first := model.Account{ID: uuid.NewString(), UserID: owner, Name: "Large", Type: "cash", CurrentBalance: 90071992547408}
			if err := repos.Account.Create(&first); err != nil {
				t.Fatal(err)
			}
			if raw {
				if err := repos.Account.DB().Exec("UPDATE accounts SET current_balance_cents = ? WHERE id = ?", int64(9_007_199_254_740_799), first.ID).Error; err != nil {
					t.Fatal(err)
				}
			} else if err := repos.Account.Create(&model.Account{ID: uuid.NewString(), UserID: owner, Name: "Cent", Type: "cash", CurrentBalance: 0.01}); err != nil {
				t.Fatal(err)
			}
			summary, err := NewAccountService(repos.Account).GetSummary(owner)
			if !errors.Is(err, ErrAccountSummaryOverflow) || summary != nil {
				t.Fatalf("account summary rounded a stored fact: %+v %v", summary, err)
			}
		})
	}
}

func TestCoreNetWorthDecisionLossRollsBack(t *testing.T) {
	for _, kind := range []string{"account-plus-claim", "claims-subtotal"} {
		t.Run(kind, func(t *testing.T) {
			svc, db, owner := newNetWorthFixture(t)
			if kind == "account-plus-claim" {
				if err := db.Create(&model.Account{ID: uuid.NewString(), UserID: owner, Name: "Large account", Type: "cash", CurrentBalance: 90071992547408}).Error; err != nil {
					t.Fatal(err)
				}
			} else {
				large := netWorthLending(t, db, owner, 90071992547408, "lend_out")
				current := currentNetWorth(t, svc, owner)
				decideNetWorth(t, svc, owner, candidateFor(t, current, large.ID), model.NetWorthInclude)
			}
			tiny := netWorthLending(t, db, owner, 0.01, "lend_out")
			source := candidateFor(t, currentNetWorth(t, svc, owner), tiny.ID)
			before := reminderIntegerSnapshot(t, db, owner)
			var decisionsBefore []model.NetWorthDecision
			if err := db.Where("user_id = ?", owner).Order("id").Find(&decisionsBefore).Error; err != nil {
				t.Fatal(err)
			}
			result, err := svc.AppendDecision(owner, NetWorthDecisionRequest{
				SourceType: source.SourceType, SourceID: source.SourceID, SourceRevision: source.SourceRevision,
				ExpectedRevision: source.DecisionRevision, Decision: model.NetWorthInclude,
			})
			if !errors.Is(err, ErrNetWorthInvalid) || result != nil {
				t.Errorf("net worth published a lossy aggregate: %+v %v", result, err)
			}
			var decisionsAfter []model.NetWorthDecision
			if err := db.Where("user_id = ?", owner).Order("id").Find(&decisionsAfter).Error; err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(decisionsBefore, decisionsAfter) || !reflect.DeepEqual(before, reminderIntegerSnapshot(t, db, owner)) {
				t.Fatal("failed decision left a declaration or financial mutation")
			}
		})
	}
}

func TestCoreNetWorthInvalidPlanCannotBecomeConfirmedAmount(t *testing.T) {
	svc, db, owner := newNetWorthFixture(t)
	plan := model.DebtPlan{ID: uuid.NewString(), UserID: owner, Name: "Boundary plan", PrincipalBalance: 90071992547408, InterestBalance: 0.01, Status: "active"}
	if err := db.Create(&plan).Error; err != nil {
		t.Fatal(err)
	}
	value, err := svc.GetCurrent(owner)
	if err != nil {
		t.Fatal(err)
	}
	candidate := candidateFor(t, value, plan.ID)
	if candidate.CanInclude || candidate.Amount != nil || value.Coverage != "pending" {
		t.Fatalf("lossy plan became a known payable: %+v", value)
	}
}

func TestCoreNetWorthRejectsLossyStoredAccount(t *testing.T) {
	svc, db, owner := newNetWorthFixture(t)
	account := model.Account{ID: uuid.NewString(), UserID: owner, Name: "Stored boundary", Type: "cash", CurrentBalance: 1}
	if err := db.Create(&account).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec("UPDATE accounts SET current_balance_cents = ? WHERE id = ?", int64(9_007_199_254_740_799), account.ID).Error; err != nil {
		t.Fatal(err)
	}
	value, err := svc.GetCurrent(owner)
	if err == nil || value != nil {
		t.Fatalf("net worth rounded its original source: %+v %v", value, err)
	}
}

func TestCoreLargeValidAccountTotalsRemainAvailable(t *testing.T) {
	_, repos, owner := newTransactionTestService(t)
	for _, amount := range []money.Amount{90071992547408, 0.02} {
		if err := repos.Account.Create(&model.Account{ID: uuid.NewString(), UserID: owner, Name: "Representable total", Type: "cash", CurrentBalance: amount}); err != nil {
			t.Fatal(err)
		}
	}
	summary, err := NewAccountService(repos.Account).GetSummary(owner)
	if err != nil || summary.TotalAssets != 90071992547408.02 {
		t.Fatalf("a lossless large aggregate was rejected: %+v %v", summary, err)
	}
}

func TestCoreNetWorthRejectsLossyStoredSources(t *testing.T) {
	for _, kind := range []string{"lendings", "debt_plans", "reminders"} {
		t.Run(kind, func(t *testing.T) {
			svc, db, owner := newNetWorthFixture(t)
			id := uuid.NewString()
			column := "current_balance_cents"
			switch kind {
			case "lendings":
				row := netWorthLending(t, db, owner, 1, "lend_out")
				id = row.ID
			case "debt_plans":
				column = "principal_balance_cents"
				if err := db.Create(&model.DebtPlan{ID: id, UserID: owner, Name: "Stored source", PrincipalBalance: 1, Status: "active"}).Error; err != nil {
					t.Fatal(err)
				}
			case "reminders":
				balance := money.Amount(1)
				if err := db.Create(&model.Reminder{ID: id, UserID: owner, Name: "Stored source", PaymentDay: 15, CurrentBalance: &balance}).Error; err != nil {
					t.Fatal(err)
				}
			}
			if err := db.Exec("UPDATE "+kind+" SET "+column+" = ? WHERE id = ?", int64(9_007_199_254_740_799), id).Error; err != nil {
				t.Fatal(err)
			}
			value, err := svc.GetCurrent(owner)
			if err == nil || value != nil {
				t.Fatalf("source lost an original cent before inclusion: %+v %v", value, err)
			}
		})
	}
}
