package service

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"testing"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
	"github.com/sky/personal-ledger/internal/repository"
	"gorm.io/gorm"
)

type reminderSpendingFixture struct {
	tx       *TransactionService
	service  *ReminderService
	repos    *repository.Repositories
	userID   uint
	debt     string
	cash     string
	reminder *model.Reminder
}

func newReminderSpendingFixture(t *testing.T) reminderSpendingFixture {
	t.Helper()
	tx, repos, userID := newTransactionTestService(t)
	t.Cleanup(func() {
		db, err := repos.Transaction.DB().DB()
		if err != nil {
			t.Error(err)
			return
		}
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})
	svc, _ := repaymentServices(repos)
	debt := createTypedAccountForTest(t, repos, userID, "loan", 5000)
	cash := createAccountForTest(t, repos, userID, 10000)
	reminder, err := svc.Create(userID, CreateReminderRequest{
		Name: "Synthetic spending policy", AccountID: &debt, PaymentDay: 15,
	})
	if err != nil {
		t.Fatal(err)
	}
	return reminderSpendingFixture{tx, svc, repos, userID, debt, cash, reminder}
}

func spendingJSON(t *testing.T, value any) map[string]json.RawMessage {
	t.Helper()
	raw, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &fields); err != nil {
		t.Fatal(err)
	}
	return fields
}

func spendingPaymentRequest(t *testing.T, f reminderSpendingFixture, fields string) RecordPaymentRequest {
	t.Helper()
	var req RecordPaymentRequest
	body := fmt.Sprintf(`{"amount":1020,"principal_amount":1000,"interest_amount":20,"account_id":%q%s}`, f.cash, fields)
	if err := json.Unmarshal([]byte(body), &req); err != nil {
		t.Fatal(err)
	}
	return req
}

func patchSpendingDefault(t *testing.T, f reminderSpendingFixture, body string) *model.Reminder {
	t.Helper()
	var req PatchReminderRequest
	if err := json.Unmarshal([]byte(body), &req); err != nil {
		t.Fatal(err)
	}
	got, err := f.service.Patch(f.reminder.ID, f.userID, req)
	if err != nil {
		t.Fatal(err)
	}
	return got
}

func requireSpendingField(t *testing.T, fields map[string]json.RawMessage, name, want string) {
	t.Helper()
	if got := string(fields[name]); got != want {
		t.Fatalf("%s = %s, want %s", name, got, want)
	}
}

func TestReminderSpendingDefaultCreateUpdateAndPatch(t *testing.T) {
	f := newReminderSpendingFixture(t)
	if value := spendingJSON(t, f.reminder)["principal_spending_mode"]; len(value) != 0 {
		t.Fatalf("legacy account binding guessed a spending mode: %s", value)
	}
	var create CreateReminderRequest
	if err := json.Unmarshal([]byte(`{"name":"Explicit default","payment_day":10,"principal_spending_mode":"repayment"}`), &create); err != nil {
		t.Fatal(err)
	}
	created, err := f.service.Create(f.userID, create)
	if err != nil {
		t.Fatal(err)
	}
	requireSpendingField(t, spendingJSON(t, created), "principal_spending_mode", `"repayment"`)

	patched := patchSpendingDefault(t, f, `{"principal_spending_mode":"on_payment"}`)
	requireSpendingField(t, spendingJSON(t, patched), "principal_spending_mode", `"on_payment"`)
	patched = patchSpendingDefault(t, f, `{"remark":"Metadata only"}`)
	requireSpendingField(t, spendingJSON(t, patched), "principal_spending_mode", `"on_payment"`)
	updated, err := f.service.Update(f.reminder.ID, f.userID, CreateReminderRequest{
		Name: "Legacy update", AccountID: &f.debt, PaymentDay: 15,
	})
	if err != nil {
		t.Fatal(err)
	}
	requireSpendingField(t, spendingJSON(t, updated), "principal_spending_mode", `"on_payment"`)
	var update CreateReminderRequest
	if err := json.Unmarshal([]byte(fmt.Sprintf(`{"name":"Explicit update","account_id":%q,"payment_day":15,"principal_spending_mode":"repayment"}`, f.debt)), &update); err != nil {
		t.Fatal(err)
	}
	updated, err = f.service.Update(f.reminder.ID, f.userID, update)
	if err != nil {
		t.Fatal(err)
	}
	requireSpendingField(t, spendingJSON(t, updated), "principal_spending_mode", `"repayment"`)
	for _, body := range []string{`{"principal_spending_mode":null}`, `{"principal_spending_mode":""}`} {
		patched = patchSpendingDefault(t, f, body)
		if value := spendingJSON(t, patched)["principal_spending_mode"]; len(value) != 0 {
			t.Fatalf("explicit clear retained default: %s", value)
		}
	}
}

func TestReminderSpendingDefaultRejectsInvalidModesAtomically(t *testing.T) {
	for _, action := range []string{"create", "update", "patch"} {
		t.Run(action, func(t *testing.T) {
			f := newReminderSpendingFixture(t)
			var err error
			switch action {
			case "patch":
				var req PatchReminderRequest
				if err := json.Unmarshal([]byte(`{"name":"Must roll back","principal_spending_mode":"guess"}`), &req); err != nil {
					t.Fatal(err)
				}
				_, err = f.service.Patch(f.reminder.ID, f.userID, req)
			default:
				var req CreateReminderRequest
				if err := json.Unmarshal([]byte(fmt.Sprintf(`{"name":"Must roll back","account_id":%q,"payment_day":15,"principal_spending_mode":"guess"}`, f.debt)), &req); err != nil {
					t.Fatal(err)
				}
				if action == "create" {
					_, err = f.service.Create(f.userID, req)
				} else {
					_, err = f.service.Update(f.reminder.ID, f.userID, req)
				}
			}
			if err == nil {
				t.Fatal("invalid principal spending mode was accepted")
			}
			got, err := f.service.GetByID(f.reminder.ID, f.userID)
			if err != nil || !reflect.DeepEqual(got, f.reminder) {
				t.Fatalf("invalid default changed reminder: got=%+v err=%v", got, err)
			}
			var count int64
			if err := f.repos.Transaction.DB().Model(&model.Reminder{}).Count(&count).Error; err != nil || count != 1 {
				t.Fatalf("invalid default persisted: count=%d err=%v", count, err)
			}
		})
	}
}

func TestReminderSpendingSnapshotsKeepFullPaymentAndUndo(t *testing.T) {
	for _, tc := range []struct {
		name, principal, interest                     string
		amount, principalPaid, interestPaid, spending money.Amount
	}{
		{"repayment_new_interest", "repayment", "", 1020, 1000, 20, 20},
		{"on_payment_new_interest", "on_payment", "new_expense", 1020, 1000, 20, 1020},
		{"repayment_interest_declared_recorded", "repayment", "already_recorded", 1020, 1000, 20, 0},
		{"on_payment_interest_declared_recorded", "on_payment", "already_recorded", 1020, 1000, 20, 1000},
		{"principal_only_zero_spending", "repayment", "", 1000, 1000, 0, 0},
		{"interest_only_one_cent", "repayment", "", 0.01, 0, 0.01, 0.01},
		{"principal_only_one_cent", "on_payment", "", 0.01, 0.01, 0, 0.01},
		{"fractional_split", "on_payment", "", 0.3, 0.1, 0.2, 0.3},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newReminderSpendingFixture(t)
			req := spendingPaymentRequest(t, f, fmt.Sprintf(`,"spending_policy_version":1,"principal_spending_mode":%q,"interest_spending_mode":%q`, tc.principal, tc.interest))
			req.Amount, req.PrincipalAmount, req.InterestAmount = tc.amount, tc.principalPaid, tc.interestPaid
			got, err := f.service.RecordPayment(f.reminder.ID, f.userID, req)
			if err != nil {
				t.Fatal(err)
			}
			txID := findReminderTransactionID(t, f.repos, f.userID, f.reminder.ID)
			var payment model.Transaction
			if err := f.repos.Transaction.DB().First(&payment, "id = ?", txID).Error; err != nil {
				t.Fatal(err)
			}
			fields := spendingJSON(t, payment)
			requireSpendingField(t, fields, "spending_policy_version", "1")
			requireSpendingField(t, fields, "principal_spending_mode", fmt.Sprintf("%q", tc.principal))
			interest := tc.interest
			if interest == "" {
				interest = "new_expense"
			}
			requireSpendingField(t, fields, "interest_spending_mode", fmt.Sprintf("%q", interest))
			var spending money.Amount
			if err := json.Unmarshal(fields["spending_amount"], &spending); err != nil || spending.Cents() != tc.spending.Cents() {
				t.Fatalf("spending snapshot = %s, want %v; err=%v", fields["spending_amount"], tc.spending, err)
			}
			if payment.Amount.Cents() != tc.amount.Cents() || payment.PrincipalAmount.Cents() != tc.principalPaid.Cents() || payment.InterestAmount.Cents() != tc.interestPaid.Cents() || payment.Type != "expense" || payment.Source != "reminder" {
				t.Fatalf("payment identity or original split changed: %+v", payment)
			}
			assertFloatEqual(t, "total paid", got.TotalPaid, tc.amount)
			assertFloatEqual(t, "interest paid", got.InterestPaid, tc.interestPaid)
			assertFloatEqual(t, "remaining principal", *got.CurrentBalance, money.Amount(5000).Sub(tc.principalPaid))
			assertReliabilityAccount(t, f.repos, f.cash, money.Amount(10000).Sub(tc.amount), 0)
			assertReliabilityAccount(t, f.repos, f.debt, money.Amount(5000).Sub(tc.principalPaid), tc.principalPaid)
			sourceLog := requireAccountLog(t, f.repos, f.userID, txID, f.cash, "expense")
			assertFloatEqual(t, "full payment log", sourceLog.Amount, tc.amount)
			if err := f.tx.Delete(txID, f.userID); err != nil {
				t.Fatal(err)
			}
			assertReliabilityAccount(t, f.repos, f.cash, 10000, 0)
			assertReliabilityAccount(t, f.repos, f.debt, 5000, 0)
			restored, err := f.service.GetByID(f.reminder.ID, f.userID)
			if err != nil {
				t.Fatal(err)
			}
			if restored.TotalPaid != 0 || restored.InterestPaid != 0 || restored.CurrentBalance == nil || *restored.CurrentBalance != 5000 {
				t.Fatalf("undo did not restore full financial state: %+v", restored)
			}
			var deleted model.Transaction
			if err := f.repos.Transaction.DB().Unscoped().First(&deleted, "id = ?", txID).Error; err != nil || !deleted.DeletedAt.Valid {
				t.Fatalf("payment tombstone missing: %+v %v", deleted, err)
			}
			if !reflect.DeepEqual(spendingJSON(t, deleted)["spending_amount"], fields["spending_amount"]) {
				t.Fatal("undo changed immutable spending snapshot")
			}
		})
	}
}

func TestReminderSpendingInvalidRequestsLeaveNoFinancialEffects(t *testing.T) {
	for _, tc := range []struct {
		name, fields string
		noAccount    bool
	}{
		{"missing_principal_mode", `,"spending_policy_version":1`, false},
		{"invalid_principal", `,"spending_policy_version":1,"principal_spending_mode":"guess"`, false},
		{"invalid_interest", `,"spending_policy_version":1,"principal_spending_mode":"repayment","interest_spending_mode":"guess"`, false},
		{"version_zero_with_principal", `,"principal_spending_mode":"repayment"`, false},
		{"version_zero_with_interest", `,"interest_spending_mode":"new_expense"`, false},
		{"unknown_version", `,"spending_policy_version":2,"principal_spending_mode":"repayment"`, false},
		{"negative_version", `,"spending_policy_version":-1`, false},
		{"missing_payment_account", `,"spending_policy_version":1,"principal_spending_mode":"repayment"`, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newReminderSpendingFixture(t)
			req := spendingPaymentRequest(t, f, tc.fields)
			req.IdempotencyKey = "invalid-retry"
			if tc.noAccount {
				req.AccountID = nil
			}
			_, err := f.service.RecordPayment(f.reminder.ID, f.userID, req)
			if !errors.Is(err, ErrInvalidReminderPayment) {
				t.Fatalf("invalid spending request = %v, want invalid payment", err)
			}
			if tc.noAccount && !strings.Contains(err.Error(), "付款账户") {
				t.Fatalf("missing account must be actionable: %v", err)
			}
			got, err := f.service.GetByID(f.reminder.ID, f.userID)
			if err != nil || !reflect.DeepEqual(got, f.reminder) {
				t.Fatalf("invalid request mutated reminder: %+v %v", got, err)
			}
			assertReliabilityAccount(t, f.repos, f.cash, 10000, 0)
			assertReliabilityAccount(t, f.repos, f.debt, 5000, 0)
			for _, table := range []any{&model.Transaction{}, &model.AccountLog{}, &model.RepaymentRequest{}, &model.Category{}} {
				var count int64
				if err := f.repos.Transaction.DB().Model(table).Count(&count).Error; err != nil || count != 0 {
					t.Fatalf("invalid payment persisted %T: count=%d err=%v", table, count, err)
				}
			}
		})
	}
}

func TestReminderSpendingReplayUsesOriginalPayloadBeforeCurrentDefault(t *testing.T) {
	f := newReminderSpendingFixture(t)
	patchSpendingDefault(t, f, `{"principal_spending_mode":"repayment"}`)
	req := spendingPaymentRequest(t, f, `,"spending_policy_version":1,"idempotency_key":"policy-retry"`)
	if _, err := f.service.RecordPayment(f.reminder.ID, f.userID, req); err != nil {
		t.Fatal(err)
	}
	patchSpendingDefault(t, f, `{"principal_spending_mode":"on_payment"}`)
	patchSpendingDefault(t, f, `{"principal_spending_mode":null}`)
	if _, err := f.service.RecordPayment(f.reminder.ID, f.userID, req); err != nil {
		t.Fatalf("replay re-resolved current default: %v", err)
	}
	var payments []model.Transaction
	if err := f.repos.Transaction.DB().Where("reminder_id = ?", f.reminder.ID).Find(&payments).Error; err != nil || len(payments) != 1 {
		t.Fatalf("replay duplicated payment: %+v %v", payments, err)
	}
	requireSpendingField(t, spendingJSON(t, payments[0]), "principal_spending_mode", `"repayment"`)
	requireSpendingField(t, spendingJSON(t, payments[0]), "spending_amount", "20.00")
	assertReliabilityAccount(t, f.repos, f.cash, 8980, 0)
	assertReliabilityAccount(t, f.repos, f.debt, 4000, 1000)
	changed := spendingPaymentRequest(t, f, `,"spending_policy_version":1,"principal_spending_mode":"repayment","idempotency_key":"policy-retry"`)
	if _, err := f.service.RecordPayment(f.reminder.ID, f.userID, changed); !errors.Is(err, ErrIdempotencyConflict) {
		t.Fatalf("changed explicit payload reused claim: %v", err)
	}
	if err := f.tx.Delete(payments[0].ID, f.userID); err != nil {
		t.Fatal(err)
	}
	if _, err := f.service.RecordPayment(f.reminder.ID, f.userID, req); err != nil {
		t.Fatalf("replay after undo failed: %v", err)
	}
	assertReliabilityAccount(t, f.repos, f.cash, 10000, 0)
	assertReliabilityAccount(t, f.repos, f.debt, 5000, 0)
}

func TestReminderSpendingLegacyFingerprintAndPaymentRemainUnchanged(t *testing.T) {
	f := newReminderSpendingFixture(t)
	patchSpendingDefault(t, f, `{"principal_spending_mode":"repayment"}`)
	req := spendingPaymentRequest(t, f, `,"idempotency_key":"legacy-policy-retry"`)
	oldPayload := fmt.Sprintf(`{"idempotency_key":"legacy-policy-retry","amount":1020.00,"principal_amount":1000.00,"interest_amount":20.00,"account_id":%q}`, f.cash)
	raw, err := json.Marshal(req)
	if err != nil || string(raw) != oldPayload {
		t.Fatalf("legacy request serialization changed: %s err=%v", raw, err)
	}
	if _, err := f.service.RecordPayment(f.reminder.ID, f.userID, req); err != nil {
		t.Fatal(err)
	}
	var claim model.RepaymentRequest
	if err := f.repos.Transaction.DB().First(&claim).Error; err != nil {
		t.Fatal(err)
	}
	hash := sha256.Sum256([]byte(oldPayload))
	if claim.PayloadHash != hex.EncodeToString(hash[:]) {
		t.Fatalf("legacy payload hash changed: %s", claim.PayloadHash)
	}
	var payment model.Transaction
	if err := f.repos.Transaction.DB().Where("reminder_id = ?", f.reminder.ID).First(&payment).Error; err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"spending_policy_version", "spending_amount", "principal_spending_mode", "interest_spending_mode"} {
		if field := spendingJSON(t, payment)[name]; len(field) != 0 {
			t.Fatalf("legacy payment acquired new policy: %s=%s", name, field)
		}
	}
	assertFloatEqual(t, "legacy full amount", payment.Amount, 1020)
	patchSpendingDefault(t, f, `{"principal_spending_mode":"on_payment"}`)
	if _, err := f.service.RecordPayment(f.reminder.ID, f.userID, req); err != nil {
		t.Fatal(err)
	}
	assertReliabilityAccount(t, f.repos, f.cash, 8980, 0)
	req.IdempotencyKey = "legacy-without-account"
	req.AccountID = nil
	if _, err := f.service.RecordPayment(f.reminder.ID, f.userID, req); err != nil {
		t.Fatalf("legacy account-free payment lost compatibility: %v", err)
	}
}

func TestReminderSpendingDefaultOverrideAndInterestNotInferred(t *testing.T) {
	f := newReminderSpendingFixture(t)
	patchSpendingDefault(t, f, `{"principal_spending_mode":"repayment","total_interest":999}`)
	req := spendingPaymentRequest(t, f, `,"spending_policy_version":1,"principal_spending_mode":"on_payment"`)
	if _, err := f.service.RecordPayment(f.reminder.ID, f.userID, req); err != nil {
		t.Fatal(err)
	}
	var payment model.Transaction
	if err := f.repos.Transaction.DB().Where("reminder_id = ?", f.reminder.ID).First(&payment).Error; err != nil {
		t.Fatal(err)
	}
	requireSpendingField(t, spendingJSON(t, payment), "principal_spending_mode", `"on_payment"`)
	requireSpendingField(t, spendingJSON(t, payment), "interest_spending_mode", `"new_expense"`)
	requireSpendingField(t, spendingJSON(t, payment), "spending_amount", "1020.00")
}

func TestReminderSpendingLateFailureRollsBackAndSameKeyCanRetry(t *testing.T) {
	f := newReminderSpendingFixture(t)
	req := spendingPaymentRequest(t, f, `,"spending_policy_version":1,"principal_spending_mode":"repayment","idempotency_key":"late-failure"`)
	db := f.repos.Transaction.DB()
	callback := "test:reminder-spending-late-log-failure"
	injected := errors.New("synthetic log failure")
	if err := db.Callback().Create().Before("gorm:create").Register(callback, func(tx *gorm.DB) {
		if tx.Statement.Schema != nil && tx.Statement.Schema.Table == "account_logs" {
			tx.AddError(injected)
		}
	}); err != nil {
		t.Fatal(err)
	}
	callbackRegistered := true
	defer func() {
		if callbackRegistered {
			if err := db.Callback().Create().Remove(callback); err != nil {
				t.Error(err)
			}
		}
	}()
	if _, err := f.service.RecordPayment(f.reminder.ID, f.userID, req); !errors.Is(err, injected) {
		t.Fatalf("late failure = %v", err)
	}
	assertReliabilityAccount(t, f.repos, f.cash, 10000, 0)
	assertReliabilityAccount(t, f.repos, f.debt, 5000, 0)
	for _, table := range []any{&model.Transaction{}, &model.RepaymentRequest{}, &model.Category{}, &model.AccountLog{}} {
		var count int64
		if err := db.Model(table).Count(&count).Error; err != nil || count != 0 {
			t.Fatalf("failed transaction leaked %T: count=%d err=%v", table, count, err)
		}
	}
	got, err := f.service.GetByID(f.reminder.ID, f.userID)
	if err != nil || !reflect.DeepEqual(got, f.reminder) {
		t.Fatalf("failed transaction changed reminder: %+v %v", got, err)
	}
	if err := db.Callback().Create().Remove(callback); err != nil {
		t.Fatal(err)
	}
	callbackRegistered = false
	if _, err := f.service.RecordPayment(f.reminder.ID, f.userID, req); err != nil {
		t.Fatalf("rolled-back claim prevented retry: %v", err)
	}
	var payment model.Transaction
	if err := db.Where("reminder_id = ?", f.reminder.ID).First(&payment).Error; err != nil {
		t.Fatal(err)
	}
	requireSpendingField(t, spendingJSON(t, payment), "spending_amount", "20.00")
}

func TestReminderSpendingOwnershipAndManagedDebtGuards(t *testing.T) {
	for _, scenario := range []string{"foreign_reminder", "foreign_source", "managed_source", "managed_target", "same_account", "overpayment", "divergent_balance"} {
		t.Run(scenario, func(t *testing.T) {
			f := newReminderSpendingFixture(t)
			req := spendingPaymentRequest(t, f, `,"spending_policy_version":1,"principal_spending_mode":"repayment"`)
			id := f.reminder.ID
			want := ErrAccountNotFound
			switch scenario {
			case "foreign_reminder":
				other := &model.User{Username: "other-reminder-owner", PasswordHash: "hash"}
				if err := f.repos.User.Create(other); err != nil {
					t.Fatal(err)
				}
				foreign, err := f.service.Create(other.ID, CreateReminderRequest{Name: "Foreign reminder", PaymentDay: 15})
				if err != nil {
					t.Fatal(err)
				}
				id, want = foreign.ID, ErrReminderNotFound
			case "foreign_source":
				other := &model.User{Username: "other", PasswordHash: "hash"}
				if err := f.repos.User.Create(other); err != nil {
					t.Fatal(err)
				}
				account := createAccountForTest(t, f.repos, other.ID, 10000)
				req.AccountID = &account
			case "managed_source", "managed_target":
				account := f.cash
				if scenario == "managed_target" {
					account = f.debt
				}
				if err := f.repos.Transaction.DB().Model(&model.Account{}).Where("id = ?", account).Update("debt_tracking_mode", model.DebtModeManaged).Error; err != nil {
					t.Fatal(err)
				}
				want = ErrManagedDebt
			case "same_account":
				req.AccountID, want = &f.debt, ErrSameAccount
			case "overpayment":
				req.Amount, req.PrincipalAmount, req.InterestAmount, want = 6000, 6000, 0, ErrInvalidReminderPayment
			case "divergent_balance":
				if err := f.repos.Transaction.DB().Model(&model.Reminder{}).Where("id = ?", id).Update("current_balance_cents", 400000).Error; err != nil {
					t.Fatal(err)
				}
				want = ErrReminderBalanceConflict
			}
			if _, err := f.service.RecordPayment(id, f.userID, req); !errors.Is(err, want) {
				t.Fatalf("guard %s = %v, want %v", scenario, err, want)
			}
			assertReliabilityAccount(t, f.repos, f.cash, 10000, 0)
			assertReliabilityAccount(t, f.repos, f.debt, 5000, 0)
			var count int64
			if err := f.repos.Transaction.DB().Model(&model.Transaction{}).Count(&count).Error; err != nil || count != 0 {
				t.Fatalf("rejected guard created payment: count=%d err=%v", count, err)
			}
		})
	}
}
