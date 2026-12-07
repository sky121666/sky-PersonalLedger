package service

import (
	"errors"
	"fmt"
	"math"
	"reflect"
	"testing"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
	"github.com/sky/personal-ledger/internal/repository"
	"gorm.io/gorm"
)

func reminderIntegerFixture(t *testing.T) (*ReminderService, *TransactionService, *repository.Repositories, uint, string, string, *model.Reminder) {
	t.Helper()
	tx, repos, user := newTransactionTestService(t)
	svc, _ := repaymentServices(repos)
	debt := createTypedAccountForTest(t, repos, user, "loan", 500)
	cash := createAccountForTest(t, repos, user, 1000)
	r, err := svc.Create(user, CreateReminderRequest{Name: "Integer boundary", AccountID: &debt, PaymentDay: 15})
	if err != nil {
		t.Fatal(err)
	}
	return svc, tx, repos, user, debt, cash, r
}

func reminderIntegerSnapshot(t *testing.T, db *gorm.DB, user uint) map[string][]map[string]any {
	t.Helper()
	state := financeAtomicitySnapshot(t, db, user)
	var reminders []map[string]any
	if err := db.Table("reminders").Where("user_id = ?", user).Order("id").Find(&reminders).Error; err != nil {
		t.Fatal(err)
	}
	state["reminders"] = reminders
	return state
}

func TestReminderIntegerAccountPaidOverflowRollsBackAndReleasesKey(t *testing.T) {
	svc, _, repos, user, debt, cash, r := reminderIntegerFixture(t)
	db := repos.Account.DB()
	if err := db.Exec("UPDATE accounts SET total_paid_cents = ? WHERE id = ?", int64(9007199254740000), debt).Error; err != nil {
		t.Fatal(err)
	}
	before := reminderIntegerSnapshot(t, db, user)
	req := RecordPaymentRequest{Amount: 20, AccountID: &cash, IdempotencyKey: "integer-overflow-original"}
	if _, err := svc.RecordPayment(r.ID, user, req); err == nil {
		t.Error("account cumulative principal exceeded the supported range")
	}
	if after := reminderIntegerSnapshot(t, db, user); !reflect.DeepEqual(before, after) {
		t.Fatal("rejected cumulative overflow left reminder, balance, log or request changes")
	}
	// Repair only the synthetic fixture, then retry the original request.
	if err := db.Exec("UPDATE accounts SET total_paid_cents = 0 WHERE id = ?", debt).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := svc.RecordPayment(r.ID, user, req); err != nil {
		t.Fatalf("failed attempt consumed original key: %v", err)
	}
	assertReliabilityAccount(t, repos, debt, 480, 20)
	assertReliabilityAccount(t, repos, cash, 980, 0)
}

func TestReminderIntegerUnrepresentableAccumulationIsRejected(t *testing.T) {
	for _, target := range []string{"reminder-total", "reminder-interest", "account-total"} {
		t.Run(target, func(t *testing.T) {
			svc, _, repos, user, debt, cash, r := reminderIntegerFixture(t)
			db := repos.Account.DB()
			req := RecordPaymentRequest{Amount: 0.01, AccountID: &cash, IdempotencyKey: target}
			query, id := "UPDATE reminders SET total_paid_cents = ? WHERE id = ?", r.ID
			if target == "reminder-interest" {
				query = "UPDATE reminders SET interest_paid_cents = ? WHERE id = ?"
				req.InterestAmount = 0.01
			}
			if target == "account-total" {
				query, id = "UPDATE accounts SET total_paid_cents = ? WHERE id = ?", debt
			}
			if err := db.Exec(query, int64(7036874417766400), id).Error; err != nil {
				t.Fatal(err)
			}
			before := reminderIntegerSnapshot(t, db, user)
			if _, err := svc.RecordPayment(r.ID, user, req); err == nil {
				t.Error("one cent was accepted although the result cannot round-trip through the legacy DTO")
			}
			if after := reminderIntegerSnapshot(t, db, user); !reflect.DeepEqual(before, after) {
				t.Fatal("unrepresentable cumulative result changed stored facts")
			}
		})
	}
}

func TestReminderIntegerSplitRejectsNonFiniteInputs(t *testing.T) {
	for _, req := range []RecordPaymentRequest{
		{Amount: money.Amount(math.NaN())}, {Amount: money.Amount(math.Inf(1))},
		{Amount: 20, PrincipalAmount: money.Amount(math.NaN())},
		{Amount: 20, InterestAmount: money.Amount(math.NaN())},
	} {
		if _, _, err := normalizeReminderPaymentSplit(req); err == nil {
			t.Errorf("invalid split accepted: %+v", req)
		}
	}
}

func TestReminderIntegerUndoUnrepresentableBalanceIsAtomic(t *testing.T) {
	for _, target := range []string{"reminder", "account"} {
		t.Run(target, func(t *testing.T) {
			svc, tx, repos, user, debt, cash, r := reminderIntegerFixture(t)
			if _, err := svc.RecordPayment(r.ID, user, RecordPaymentRequest{Amount: 0.01, AccountID: &cash, IdempotencyKey: "pay"}); err != nil {
				t.Fatal(err)
			}
			id := findReminderTransactionID(t, repos, user, r.ID)
			db := repos.Account.DB()
			query, targetID := "UPDATE reminders SET current_balance_cents = ? WHERE id = ?", r.ID
			if target == "account" {
				query, targetID = "UPDATE accounts SET current_balance_cents = ? WHERE id = ?", debt
			}
			if err := db.Exec(query, int64(7036874417766400), targetID).Error; err != nil {
				t.Fatal(err)
			}
			before := reminderIntegerSnapshot(t, db, user)
			if err := tx.Delete(id, user); err == nil {
				t.Error("undo accepted a balance which cannot preserve its last cent")
			}
			if after := reminderIntegerSnapshot(t, db, user); !reflect.DeepEqual(before, after) {
				t.Fatal("failed undo changed cash, reminder, debt, logs or original transaction")
			}
			if err := db.Exec(query, int64(49999), targetID).Error; err != nil {
				t.Fatal(err)
			}
			if err := tx.Delete(id, user); err != nil {
				t.Fatalf("original transaction could not be reversed after fixture repair: %v", err)
			}
			assertReliabilityAccount(t, repos, debt, 500, 0)
			assertReliabilityAccount(t, repos, cash, 1000, 0)
		})
	}
}

func TestReminderIntegerStoredPrecisionLossCannotOverwriteFacts(t *testing.T) {
	for _, undo := range []bool{false, true} {
		t.Run(map[bool]string{false: "payment", true: "undo"}[undo], func(t *testing.T) {
			svc, tx, repos, user, debt, cash, r := reminderIntegerFixture(t)
			if _, err := svc.RecordPayment(r.ID, user, RecordPaymentRequest{Amount: 1, AccountID: &cash, IdempotencyKey: "original"}); err != nil {
				t.Fatal(err)
			}
			db := repos.Account.DB()
			// This raw stored integer cannot round-trip through the legacy DTO.
			if err := db.Exec("UPDATE accounts SET total_paid_cents = ? WHERE id = ?", int64(7036874417766401), debt).Error; err != nil {
				t.Fatal(err)
			}
			before := reminderIntegerSnapshot(t, db, user)
			var err error
			if undo {
				err = tx.Delete(findReminderTransactionID(t, repos, user, r.ID), user)
			} else {
				_, err = svc.RecordPayment(r.ID, user, RecordPaymentRequest{Amount: 1, AccountID: &cash, IdempotencyKey: "second"})
			}
			if err == nil {
				t.Error("stored cumulative amount was silently rounded and overwritten")
			}
			if after := reminderIntegerSnapshot(t, db, user); !reflect.DeepEqual(before, after) {
				t.Fatal("precision loss overwrote original stored facts")
			}
		})
	}
}

func TestReminderIntegerHistoricalReplayPrecedesNewSplitValidation(t *testing.T) {
	_, repos, user := newTransactionTestService(t)
	svc, _ := repaymentServices(repos)
	r, err := svc.Create(user, CreateReminderRequest{Name: "Historical standalone reminder", PaymentDay: 15})
	if err != nil {
		t.Fatal(err)
	}
	req := RecordPaymentRequest{Amount: 90071992547408.02, PrincipalAmount: 90071992547408, InterestAmount: 0.01, IdempotencyKey: "historical"}
	// The old split check accepted this request after its lossy final conversion.
	if req.PrincipalAmount.Add(req.InterestAmount).Cents() != req.Amount.Cents() {
		t.Fatal("fixture no longer represents a request accepted by the legacy split check")
	}
	db := repos.Account.DB()
	if err := db.Transaction(func(tx *gorm.DB) error {
		if _, err := claimRepaymentRequest(tx, user, "reminder", r.ID, req.IdempotencyKey, req); err != nil {
			return err
		}
		return tx.Model(&model.Reminder{}).Where("id = ?", r.ID).Updates(map[string]any{
			"total_paid_cents": req.Amount, "interest_paid_cents": req.InterestAmount,
		}).Error
	}); err != nil {
		t.Fatal(err)
	}
	before := reminderIntegerSnapshot(t, db, user)
	if _, err := svc.RecordPayment(r.ID, user, req); err != nil {
		t.Fatalf("historical committed request stopped replaying: %v", err)
	}
	req.InterestAmount = 0.02
	if _, err := svc.RecordPayment(r.ID, user, req); !errors.Is(err, ErrIdempotencyConflict) {
		t.Fatalf("different original payload must still conflict: %v", err)
	}
	if !reflect.DeepEqual(before, reminderIntegerSnapshot(t, db, user)) {
		t.Fatal("historical replay or conflict changed stored facts")
	}
}

func TestReminderIntegerSourceCashLogCannotLoseCent(t *testing.T) {
	for _, stored := range []int64{9_007_199_254_740_800, 9_007_199_254_740_799} {
		t.Run(fmt.Sprint(stored), func(t *testing.T) {
			svc, _, repos, user, _, cash, r := reminderIntegerFixture(t)
			db := repos.Account.DB()
			if err := db.Exec("UPDATE accounts SET current_balance_cents = ? WHERE id = ?", stored, cash).Error; err != nil {
				t.Fatal(err)
			}
			before := reminderIntegerSnapshot(t, db, user)
			if _, err := svc.RecordPayment(r.ID, user, RecordPaymentRequest{Amount: 0.01, AccountID: &cash, IdempotencyKey: "cash-cent"}); err == nil {
				t.Error("source balance and its log could disagree on the last cent")
			}
			if !reflect.DeepEqual(before, reminderIntegerSnapshot(t, db, user)) {
				t.Fatal("lossy cash write partially committed")
			}
		})
	}
}
