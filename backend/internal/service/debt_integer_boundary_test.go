package service

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"testing"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
	"gorm.io/gorm"
)

// This integer is exactly representable by the legacy adapter; adding one cent
// is not. The expected rejection is independent of Amount.Add/FromCents.
const debtBoundaryCents int64 = 9007199254740800

func debtBoundarySnapshot(t *testing.T, db *gorm.DB) string {
	t.Helper()
	state := make(map[string][]map[string]any)
	for _, table := range []string{"accounts", "debt_plans", "debt_operations", "debt_allocations", "account_logs", "transactions", "categories"} {
		var rows []map[string]any
		if err := db.Table(table).Order("id").Find(&rows).Error; err != nil {
			t.Fatal(err)
		}
		state[table] = rows
	}
	data, err := json.Marshal(state)
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

func debtBoundaryAssertRejected(t *testing.T, db *gorm.DB, before string, err error) {
	t.Helper()
	if err == nil {
		t.Error("accepted a financial write that cannot preserve integer cents")
	}
	if after := debtBoundarySnapshot(t, db); after != before {
		t.Error("rejected write changed raw SQL financial state, evidence, projection, or retry key")
	}
}

func TestDebtIntegerBoundarySumsAndEvidence(t *testing.T) {
	large := money.Amount(90071992547408)
	for _, delta := range []money.Amount{0.01, -0.01} {
		if value, err := sumDebtMoney(large, delta); err == nil {
			t.Errorf("sum accepted inexact result: %v + %v = %v", large, delta, value)
		}
	}
	if _, _, _, err := normalizeDebtParts([]DebtPaymentPart{{PlanID: "a", Principal: large}, {PlanID: "b", Principal: 0.01}}, false); err == nil {
		t.Error("parts accepted inexact accumulated principal")
	}
	// Both components are individually valid; their accumulated paid principal
	// loses a cent. The old rounded total would authorize this forged evidence.
	parts := []model.DebtAllocation{
		{UserID: 1, OperationID: "payment", PrincipalDelta: -large, PrincipalPaidDelta: large},
		{UserID: 1, OperationID: "payment", PrincipalDelta: -0.01, PrincipalPaidDelta: 0.01},
	}
	op := model.DebtOperation{ID: "payment", UserID: 1, Kind: "payment", SourceKind: "external", Amount: 90071992547408.02}
	if _, err := expectedDebtEffects(op, parts, nil, nil); err == nil {
		t.Error("evidence accepted rounded accumulated principal")
	}
	if effect := debtLogEffect(model.AccountLog{BalanceAfter: large, BalanceBefore: -0.01}); effect.valid() {
		t.Error("account log accepted an inexact balance delta")
	}
}

func TestDebtIntegerBoundaryCreatePlanRollsBack(t *testing.T) {
	f := newDebtFixture(t)
	db := f.repos.Account.DB()
	before := debtBoundarySnapshot(t, db)
	_, err := f.svc.CreatePlan(f.user, CreateDebtPlanRequest{Name: "boundary", Scope: "standalone",
		OriginalPrincipal: 90071992547408, OpeningPrincipal: 90071992547408, BookedInterest: 0.01, IdempotencyKey: "boundary-open"})
	debtBoundaryAssertRejected(t, db, before, err)
}

func TestDebtIntegerBoundaryPlanFieldsCAS(t *testing.T) {
	for _, column := range []string{"principal_balance_cents", "interest_balance_cents", "principal_paid_cents", "interest_paid_cents"} {
		t.Run(column, func(t *testing.T) {
			f := newDebtFixture(t)
			db := f.repos.Account.DB()
			plan, err := f.svc.CreatePlan(f.user, CreateDebtPlanRequest{Name: "standalone", Scope: "standalone", OriginalPrincipal: 1, OpeningPrincipal: 1, IdempotencyKey: "standalone"})
			if err != nil {
				t.Fatal(err)
			}
			// Raw SQL preserves a cent that the current Amount.Scan rounds away.
			if err := db.Model(&model.DebtPlan{}).Where("id = ?", plan.ID).Update(column, debtBoundaryCents+1).Error; err != nil {
				t.Fatal(err)
			}
			before := debtBoundarySnapshot(t, db)
			_, err = f.svc.BookInterest(f.user, plan.ID, DebtInterestRequest{Amount: 0.02, IdempotencyKey: "cas-interest"})
			debtBoundaryAssertRejected(t, db, before, err)
		})
	}
}

func TestDebtIntegerBoundaryAccountFieldsCAS(t *testing.T) {
	for _, column := range []string{"unplanned_debt_cents", "unapplied_payment_cents", "total_paid_cents", "debt_unclassified_cents"} {
		t.Run(column, func(t *testing.T) {
			f := newDebtFixture(t)
			db := f.repos.Account.DB()
			if err := db.Model(&model.Account{}).Where("id = ?", f.debt).Update(column, debtBoundaryCents+1).Error; err != nil {
				t.Fatal(err)
			}
			before := debtBoundarySnapshot(t, db)
			_, err := f.svc.write(f.user, "boundary", f.debt, "cas-account", struct{}{}, func(tx *gorm.DB, op *model.DebtOperation) error {
				return mutateDebtAccountEffectTx(tx, op, f.debt, debtAccountEffect{Balance: 1}, "boundary", nil)
			})
			debtBoundaryAssertRejected(t, db, before, err)
		})
	}
}

func TestDebtIntegerBoundaryPaidTotalsRejectAndRetry(t *testing.T) {
	for _, target := range []string{"principal_paid_cents", "interest_paid_cents", "total_paid_cents"} {
		t.Run(target, func(t *testing.T) {
			f := newDebtFixture(t)
			db := f.repos.Account.DB()
			table, id := "debt_plans", f.a
			part := DebtPaymentPart{PlanID: f.a, Principal: 0.01}
			if target == "interest_paid_cents" {
				part.Principal, part.CashInterest = 0, 0.01
			}
			if target == "total_paid_cents" {
				table, id = "accounts", f.debt
			}
			if err := db.Table(table).Where("id = ?", id).Update(target, debtBoundaryCents).Error; err != nil {
				t.Fatal(err)
			}
			req := DebtPaymentRequest{AccountID: &f.debt, SourceKind: "account", SourceAccountID: &f.cash, Amount: 0.01,
				Allocations: []DebtPaymentPart{part}, IdempotencyKey: "paid-boundary"}
			before := debtBoundarySnapshot(t, db)
			_, err := f.svc.Pay(f.user, req)
			debtBoundaryAssertRejected(t, db, before, err)
			if err := db.Table(table).Where("id = ?", id).Update(target, 0).Error; err != nil {
				t.Fatal(err)
			}
			op, err := f.svc.Pay(f.user, req)
			if err != nil {
				t.Fatal(err)
			}
			after := debtBoundarySnapshot(t, db)
			replay, err := f.svc.Pay(f.user, req)
			if err != nil || replay == nil || replay.ID != op.ID || debtBoundarySnapshot(t, db) != after {
				t.Fatalf("same original request must retry then replay without a second write: %v", err)
			}
		})
	}
}

func TestDebtIntegerBoundaryReplacementRollsBackReversal(t *testing.T) {
	f := newDebtFixture(t)
	db := f.repos.Account.DB()
	payment, err := f.svc.Pay(f.user, DebtPaymentRequest{AccountID: &f.debt, SourceKind: "account", SourceAccountID: &f.cash,
		Amount: 0.02, UnappliedAmount: 0.02, IdempotencyKey: "pending"})
	if err != nil {
		t.Fatal(err)
	}
	prior, err := f.svc.Allocate(f.user, payment.ID, DebtAllocateRequest{Allocations: []DebtPaymentPart{{PlanID: f.a, Principal: 0.01}}, IdempotencyKey: "prior"})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&model.DebtPlan{}).Where("id = ?", f.b).Update("principal_paid_cents", debtBoundaryCents).Error; err != nil {
		t.Fatal(err)
	}
	req := DebtAllocateRequest{ReplaceOperationID: prior.ID, Allocations: []DebtPaymentPart{{PlanID: f.b, Principal: 0.01}}, IdempotencyKey: "replacement"}
	before := debtBoundarySnapshot(t, db)
	_, err = f.svc.Allocate(f.user, payment.ID, req)
	debtBoundaryAssertRejected(t, db, before, err)
	if err := db.Model(&model.DebtPlan{}).Where("id = ?", f.b).Update("principal_paid_cents", 0).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.Allocate(f.user, payment.ID, req); err != nil {
		t.Fatal(err)
	}
	debtAssert(t, f, 999.98, 1999.98, 600, 299.99, 100, 0.01)
}

func TestDebtIntegerBoundaryCascadeReversalRollsBack(t *testing.T) {
	f := newDebtFixture(t)
	db := f.repos.Account.DB()
	payment, err := f.svc.Pay(f.user, DebtPaymentRequest{AccountID: &f.debt, SourceKind: "account", SourceAccountID: &f.cash,
		Amount: 0.01, UnappliedAmount: 0.01, IdempotencyKey: "pending"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.Allocate(f.user, payment.ID, DebtAllocateRequest{Allocations: []DebtPaymentPart{{PlanID: f.a, Principal: 0.01}}, IdempotencyKey: "child"}); err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&model.Account{}).Where("id = ?", f.cash).Update("current_balance_cents", debtBoundaryCents).Error; err != nil {
		t.Fatal(err)
	}
	before := debtBoundarySnapshot(t, db)
	_, err = f.svc.Reverse(f.user, payment.ID, DebtReverseRequest{IdempotencyKey: "reverse-boundary"})
	debtBoundaryAssertRejected(t, db, before, err)
}

func TestDebtIntegerBoundaryHistoricalRequestReplaysBeforeNewValidation(t *testing.T) {
	for _, kind := range []string{"payment", "allocation"} {
		t.Run(kind, func(t *testing.T) {
			f := newDebtFixture(t)
			db := f.repos.Account.DB()
			// Match the old normalized request, including sorted parts and the
			// unmodified decimal JSON, but not its lossy arithmetic result.
			parts := []DebtPaymentPart{{PlanID: "a", Principal: 90071992547408}, {PlanID: "b", Principal: 0.01}}
			payment := DebtPaymentRequest{AccountID: &f.debt, SourceKind: "external", Amount: 90071992547408.02,
				Allocations: parts, IdempotencyKey: "historical"}
			allocation := DebtAllocateRequest{Allocations: parts, IdempotencyKey: "historical"}
			var payload any = payment
			target := f.debt + "standalone"
			if kind == "allocation" {
				payload, target = allocation, "historical-parent"
			}
			raw, err := json.Marshal(payload)
			if err != nil {
				t.Fatal(err)
			}
			keySum, bodySum := sha256.Sum256([]byte(kind+"\x00"+target+"\x00historical")), sha256.Sum256(raw)
			keyHash := hex.EncodeToString(keySum[:])
			original := model.DebtOperation{ID: "historical-operation", UserID: f.user, Kind: kind, SourceKind: "external",
				RequestKeyHash: &keyHash, RequestHash: hex.EncodeToString(bodySum[:]), Amount: 90071992547408.02}
			if err := db.Create(&original).Error; err != nil {
				t.Fatal(err)
			}
			before := debtBoundarySnapshot(t, db)
			// Callers may submit the original unsorted list; canonicalization
			// must still produce the same request hash.
			payment.Allocations = []DebtPaymentPart{parts[1], parts[0]}
			allocation.Allocations = payment.Allocations
			var replay *model.DebtOperation
			if kind == "payment" {
				replay, err = f.svc.Pay(f.user, payment)
			} else {
				replay, err = f.svc.Allocate(f.user, target, allocation)
			}
			if err != nil || replay == nil || replay.ID != original.ID {
				t.Fatalf("historical successful request must replay before new arithmetic validation: %v", err)
			}
			if debtBoundarySnapshot(t, db) != before {
				t.Fatal("historical retry wrote financial state")
			}
		})
	}
}

func TestDebtIntegerBoundaryAccountEffectsRejectLossAndNegativeCounters(t *testing.T) {
	for _, tc := range []struct {
		name, column string
		before       int64
		effect       debtAccountEffect
	}{
		{"balance-loss", "current_balance_cents", debtBoundaryCents, debtAccountEffect{Balance: 0.01}},
		{"unplanned-loss", "unplanned_debt_cents", debtBoundaryCents, debtAccountEffect{Unplanned: 0.01}},
		{"pending-loss", "unapplied_payment_cents", debtBoundaryCents, debtAccountEffect{Pending: 0.01}},
		{"paid-loss", "total_paid_cents", debtBoundaryCents, debtAccountEffect{Principal: 0.01}},
		{"review-loss", "debt_unclassified_cents", -debtBoundaryCents, debtAccountEffect{Review: -0.01}},
		{"unplanned-negative", "unplanned_debt_cents", 0, debtAccountEffect{Unplanned: -0.01}},
		{"pending-negative", "unapplied_payment_cents", 0, debtAccountEffect{Pending: -0.01}},
		{"paid-negative", "total_paid_cents", 0, debtAccountEffect{Principal: -0.01}},
		{"integer-range", "total_paid_cents", debtBoundaryCents, debtAccountEffect{Principal: 2}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newDebtFixture(t)
			db := f.repos.Account.DB()
			if err := db.Model(&model.Account{}).Where("id = ?", f.debt).Update(tc.column, tc.before).Error; err != nil {
				t.Fatal(err)
			}
			before := debtBoundarySnapshot(t, db)
			_, err := f.svc.write(f.user, "boundary", f.debt, tc.name, struct{}{}, func(tx *gorm.DB, op *model.DebtOperation) error {
				return mutateDebtAccountEffectTx(tx, op, f.debt, tc.effect, "boundary", nil)
			})
			debtBoundaryAssertRejected(t, db, before, err)
		})
	}
}

func TestDebtIntegerBoundaryPlanCountersCannotBecomeNegative(t *testing.T) {
	for _, tc := range []struct {
		name   string
		effect model.DebtAllocation
	}{
		{"principal", model.DebtAllocation{PrincipalDelta: -600.01}},
		{"interest", model.DebtAllocation{InterestDelta: -0.01}},
		{"principal-paid", model.DebtAllocation{PrincipalPaidDelta: -0.01}},
		{"interest-paid", model.DebtAllocation{InterestPaidDelta: -0.01}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newDebtFixture(t)
			db := f.repos.Account.DB()
			before := debtBoundarySnapshot(t, db)
			tc.effect.PlanID = f.a
			_, err := f.svc.write(f.user, "boundary", f.debt, tc.name, struct{}{}, func(tx *gorm.DB, op *model.DebtOperation) error {
				op.AccountID = &f.debt
				return applyDebtAllocationTx(tx, op, tc.effect)
			})
			debtBoundaryAssertRejected(t, db, before, err)
		})
	}
}

func TestDebtIntegerBoundaryPreservesLegacyInputNormalization(t *testing.T) {
	f := newDebtFixture(t)
	db := f.repos.Account.DB()
	req := DebtPaymentRequest{AccountID: &f.debt, SourceKind: "account", SourceAccountID: &f.cash, Amount: 0.105,
		Allocations: []DebtPaymentPart{{PlanID: f.a, Principal: 0.105}}, IdempotencyKey: "legacy-rounding"}
	op, err := f.svc.Pay(f.user, req)
	if err != nil {
		t.Fatal(err)
	}
	debtAssert(t, f, 999.89, 1999.89, 599.89, 300, 100, 0)
	var paid int64
	if err := db.Table("accounts").Select("total_paid_cents").Where("id = ?", f.debt).Scan(&paid).Error; err != nil || paid != 11 {
		t.Fatalf("legacy input must keep its original eleven cents: paid=%d error=%v", paid, err)
	}
	before := debtBoundarySnapshot(t, db)
	if replay, err := f.svc.Pay(f.user, req); err != nil || replay == nil || replay.ID != op.ID || debtBoundarySnapshot(t, db) != before {
		t.Fatalf("legacy normalized request must replay: %v", err)
	}
	if _, err := f.svc.Reverse(f.user, op.ID, DebtReverseRequest{IdempotencyKey: "legacy-undo"}); err != nil {
		t.Fatal(err)
	}
	debtAssert(t, f, 1000, 2000, 600, 300, 100, 0)
	if got, err := sumDebtMoney(90071992547408, 0.02); err != nil || got.Cents() != 9007199254740802 {
		t.Fatalf("exactly representable high amounts must remain usable: %v %v", got, err)
	}
}
