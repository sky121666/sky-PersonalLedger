package service

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"testing"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
	"gorm.io/gorm"
)

func lendingIntegerSnapshot(t *testing.T, db *gorm.DB, userID uint) map[string][]map[string]any {
	t.Helper()
	db = db.Session(&gorm.Session{NewDB: true})
	state := make(map[string][]map[string]any)
	for _, spec := range []struct{ table, order string }{
		{"lendings", "id"}, {"lending_records", "id"},
		{"repayment_requests", "operation, target_id, key_hash"},
		{"accounts", "id"}, {"transactions", "id"}, {"account_logs", "id"}, {"categories", "id"},
	} {
		var rows []map[string]any
		if err := db.Table(spec.table).Where("user_id = ?", userID).Order(spec.order).Find(&rows).Error; err != nil {
			t.Fatalf("raw snapshot %s: %v", spec.table, err)
		}
		state[spec.table] = rows
	}
	return state
}

func lendingIntegerUnchanged(t *testing.T, db *gorm.DB, userID uint, before map[string][]map[string]any) {
	t.Helper()
	after := lendingIntegerSnapshot(t, db, userID)
	for table, rows := range before {
		if !reflect.DeepEqual(rows, after[table]) {
			t.Errorf("%s changed:\nbefore=%#v\nafter=%#v", table, rows, after[table])
		}
	}
}

func lendingIntegerRaw(t *testing.T, db *gorm.DB, query string, args ...any) int64 {
	t.Helper()
	db = db.Session(&gorm.Session{NewDB: true})
	var result int64
	if err := db.Raw(query, args...).Scan(&result).Error; err != nil {
		t.Fatal(err)
	}
	return result
}

func TestLendingIntegerCreateAccountBoundaryRollsBackAndRetries(t *testing.T) {
	for _, test := range []struct {
		name, lendingType, accountType string
		stored                         int64
		principal                      money.Amount
		wantBalance                    int64
	}{
		{"cash-income-overflow", "borrow_in", "cash", 9_007_199_254_740_000, 20, 2000},
		{"cash-income-last-cent", "borrow_in", "cash", 7_036_874_417_766_400, 0.01, 1},
		{"cash-expense-last-cent", "lend_out", "cash", 7_036_874_417_766_402, 0.01, -1},
		{"debt-expense-last-cent", "lend_out", "credit", 7_036_874_417_766_400, 0.01, 1},
		{"debt-income-last-cent", "borrow_in", "credit", 7_036_874_417_766_402, 0.01, -1},
		{"raw-source-last-cent", "borrow_in", "cash", 7_036_874_417_766_401, 0.02, 2},
	} {
		t.Run(test.name, func(t *testing.T) {
			_, repos, userID := newTransactionTestService(t)
			svc := newLendingTestService(repos)
			accountID := createTypedAccountForTest(t, repos, userID, test.accountType, 0)
			db := repos.Transaction.DB()
			if err := db.Exec("UPDATE accounts SET current_balance_cents = ? WHERE id = ?", test.stored, accountID).Error; err != nil {
				t.Fatal(err)
			}
			req := CreateLendingRequest{IdempotencyKey: "create-boundary", Type: test.lendingType, ContactName: "Account boundary",
				Principal: test.principal, LendDate: "2026-11-06", AccountID: &accountID, CreateTransaction: true}
			before := lendingIntegerSnapshot(t, db, userID)
			if _, err := svc.Create(userID, req); err == nil {
				t.Error("creation accepted an unsafe account balance or account-log endpoint")
			}
			lendingIntegerUnchanged(t, db, userID, before)
			if err := db.Exec("UPDATE accounts SET current_balance_cents = 0 WHERE id = ?", accountID).Error; err != nil {
				t.Fatal(err)
			}
			lending, err := svc.Create(userID, req)
			if err != nil {
				t.Fatalf("original creation key/payload could not retry: %v", err)
			}
			if got := lendingIntegerRaw(t, db, "SELECT current_balance_cents FROM accounts WHERE id = ?", accountID); got != test.wantBalance {
				t.Fatalf("account direction changed: %d, want %d", got, test.wantBalance)
			}
			if got := lendingIntegerRaw(t, db, "SELECT balance_after_cents FROM account_logs WHERE lending_id = ?", lending.ID); got != test.wantBalance {
				t.Fatalf("account-log endpoint differs from account: %d", got)
			}
			committed := lendingIntegerSnapshot(t, db, userID)
			if replay, err := svc.Create(userID, req); err != nil || replay == nil || replay.ID != lending.ID {
				t.Fatalf("creation did not replay: %+v, %v", replay, err)
			}
			lendingIntegerUnchanged(t, db, userID, committed)
		})
	}
}

func TestLendingIntegerRepaymentBoundaryRejectsAndRetriesOriginalIntent(t *testing.T) {
	for _, test := range []struct {
		name, column string
		stored       int64
		amount       money.Amount
		wantAmount   int64
	}{
		{"total-overflow", "total_repaid_cents", 9_007_199_254_740_000, 20, 2000},
		{"total-last-cent", "total_repaid_cents", 7_036_874_417_766_400, 0.01, 1},
		{"balance-last-cent", "current_balance_cents", 7_036_874_417_766_402, 0.01, 1},
	} {
		t.Run(test.name, func(t *testing.T) {
			_, repos, userID := newTransactionTestService(t)
			svc := newLendingTestService(repos)
			accountID := createAccountForTest(t, repos, userID, 1000)
			lending, err := svc.Create(userID, CreateLendingRequest{
				Type: "lend_out", ContactName: "Boundary", Principal: 100, LendDate: "2026-11-06",
			})
			if err != nil {
				t.Fatal(err)
			}
			db := repos.Transaction.DB()
			query := fmt.Sprintf("UPDATE lendings SET %s = ? WHERE id = ?", test.column)
			if err := db.Exec(query, test.stored, lending.ID).Error; err != nil {
				t.Fatal(err)
			}
			req := RecordRepaymentRequest{IdempotencyKey: "original-boundary", Amount: test.amount,
				RecordDate: "2026-11-06", AccountID: &accountID, CreateTransaction: true}
			before := lendingIntegerSnapshot(t, db, userID)
			if _, err := svc.RecordRepayment(lending.ID, userID, req); err == nil {
				t.Error("accepted an overflowing or unrepresentable repayment result")
			}
			lendingIntegerUnchanged(t, db, userID, before)
			repaired := int64(0)
			if test.column == "current_balance_cents" {
				repaired = 10000
			}
			if err := db.Exec(query, repaired, lending.ID).Error; err != nil {
				t.Fatal(err)
			}
			if _, err := svc.RecordRepayment(lending.ID, userID, req); err != nil {
				t.Fatalf("original key and payload could not retry: %v", err)
			}
			if balance := lendingIntegerRaw(t, db, "SELECT current_balance_cents FROM lendings WHERE id = ?", lending.ID); balance != 10000-test.wantAmount {
				t.Fatalf("retry remaining cents=%d", balance)
			}
			if paid := lendingIntegerRaw(t, db, "SELECT total_repaid_cents FROM lendings WHERE id = ?", lending.ID); paid != test.wantAmount {
				t.Fatalf("retry repaid cents=%d", paid)
			}
			committed := lendingIntegerSnapshot(t, db, userID)
			if _, err := svc.RecordRepayment(lending.ID, userID, req); err != nil {
				t.Fatalf("successful retry did not replay: %v", err)
			}
			lendingIntegerUnchanged(t, db, userID, committed)
		})
	}
}

func TestLendingIntegerSummaryRejectsOverflowAndLostCent(t *testing.T) {
	for _, test := range []struct {
		name, firstType, secondType string
		firstPrincipal, secondPrincipal,
		firstBalance, secondBalance int64
	}{
		{"lend-principal-overflow", "lend_out", "lend_out", 9_007_199_254_740_000, 2000, 0, 0},
		{"borrow-principal-overflow", "borrow_in", "borrow_in", 9_007_199_254_740_000, 2000, 0, 0},
		{"lend-principal-last-cent", "lend_out", "lend_out", 7_036_874_417_766_400, 1, 0, 0},
		{"borrow-principal-last-cent", "borrow_in", "borrow_in", 7_036_874_417_766_400, 1, 0, 0},
		{"receivable-overflow", "lend_out", "lend_out", 1, 1, 9_007_199_254_740_000, 2000},
		{"payable-overflow", "borrow_in", "borrow_in", 1, 1, 9_007_199_254_740_000, 2000},
		{"receivable-last-cent", "lend_out", "lend_out", 1, 1, 7_036_874_417_766_400, 1},
		{"payable-last-cent", "borrow_in", "borrow_in", 1, 1, 7_036_874_417_766_400, 1},
		{"net-overflow", "lend_out", "borrow_in", 1, 1, 9_007_199_254_740_000, -2000},
		{"net-last-cent", "lend_out", "borrow_in", 1, 1, 7_036_874_417_766_402, 1},
		{"raw-principal", "lend_out", "borrow_in", 7_036_874_417_766_401, 1, 0, 0},
		{"raw-active-balance", "lend_out", "borrow_in", 1, 1, 7_036_874_417_766_401, 0},
	} {
		t.Run(test.name, func(t *testing.T) {
			_, repos, userID := newTransactionTestService(t)
			svc := newLendingTestService(repos)
			db := repos.Transaction.DB()
			for _, row := range []struct {
				kind               string
				principal, balance int64
			}{
				{test.firstType, test.firstPrincipal, test.firstBalance},
				{test.secondType, test.secondPrincipal, test.secondBalance},
			} {
				lending, err := svc.Create(userID, CreateLendingRequest{
					Type: row.kind, ContactName: "Summary", Principal: 1, LendDate: "2026-11-06",
				})
				if err != nil {
					t.Fatal(err)
				}
				if err := db.Exec("UPDATE lendings SET principal_cents = ?, current_balance_cents = ? WHERE id = ?",
					row.principal, row.balance, lending.ID).Error; err != nil {
					t.Fatal(err)
				}
			}
			before := lendingIntegerSnapshot(t, db, userID)
			if summary, err := svc.GetSummary(userID); err == nil || summary != nil {
				t.Errorf("unsafe summary must fail without partial financial data: %+v, %v", summary, err)
			}
			lendingIntegerUnchanged(t, db, userID, before)
		})
	}
}

func TestLendingIntegerUndoRejectsUnrepresentableResultsAtomically(t *testing.T) {
	for _, test := range []struct {
		name, column string
		stored       int64
		amount       money.Amount
		initial      bool
	}{
		{"repayment-balance-overflow", "current_balance_cents", 9_007_199_254_740_000, 20, false},
		{"repayment-balance-last-cent", "current_balance_cents", 7_036_874_417_766_400, 0.01, false},
		{"repayment-total-last-cent", "total_repaid_cents", 7_036_874_417_766_402, 0.01, false},
		{"initial-balance-last-cent", "current_balance_cents", 7_036_874_417_766_402, 0.01, true},
	} {
		t.Run(test.name, func(t *testing.T) {
			txSvc, repos, userID := newTransactionTestService(t)
			svc := newLendingTestService(repos)
			accountID := createAccountForTest(t, repos, userID, 1000)
			principal := money.Amount(100)
			if test.initial {
				principal = test.amount
			}
			lending, err := svc.Create(userID, CreateLendingRequest{
				Type: "lend_out", ContactName: "Undo", Principal: principal, LendDate: "2026-11-06",
				AccountID: &accountID, CreateTransaction: test.initial,
			})
			if err != nil {
				t.Fatal(err)
			}
			if !test.initial {
				if _, err := svc.RecordRepayment(lending.ID, userID, RecordRepaymentRequest{
					IdempotencyKey: "undo-payment", Amount: test.amount, RecordDate: "2026-11-06",
					AccountID: &accountID, CreateTransaction: true,
				}); err != nil {
					t.Fatal(err)
				}
			}
			txIDs := findLendingTransactionIDs(t, repos, userID, lending.ID)
			if len(txIDs) != 1 {
				t.Fatalf("transaction count=%d", len(txIDs))
			}
			db := repos.Transaction.DB()
			original := lendingIntegerRaw(t, db, fmt.Sprintf("SELECT %s FROM lendings WHERE id = ?", test.column), lending.ID)
			query := fmt.Sprintf("UPDATE lendings SET %s = ? WHERE id = ?", test.column)
			if err := db.Exec(query, test.stored, lending.ID).Error; err != nil {
				t.Fatal(err)
			}
			before := lendingIntegerSnapshot(t, db, userID)
			if err := txSvc.Delete(txIDs[0], userID); err == nil {
				t.Error("undo accepted an overflowing or unrepresentable result")
			}
			lendingIntegerUnchanged(t, db, userID, before)
			if err := db.Exec(query, original, lending.ID).Error; err != nil {
				t.Fatal(err)
			}
			if err := txSvc.Delete(txIDs[0], userID); err != nil {
				t.Fatalf("original transaction could not retry undo: %v", err)
			}
			if balance := lendingIntegerRaw(t, db, "SELECT current_balance_cents FROM accounts WHERE id = ?", accountID); balance != 100000 {
				t.Fatalf("undo account cents=%d, want 100000", balance)
			}
		})
	}
}

func TestLendingIntegerStoredPrecisionLossCannotOverwriteFacts(t *testing.T) {
	for _, undo := range []bool{false, true} {
		for _, column := range []string{"current_balance_cents", "total_repaid_cents"} {
			t.Run(fmt.Sprintf("undo=%t/%s", undo, column), func(t *testing.T) {
				txSvc, repos, userID := newTransactionTestService(t)
				svc := newLendingTestService(repos)
				accountID := createAccountForTest(t, repos, userID, 1000)
				lending, err := svc.Create(userID, CreateLendingRequest{
					Type: "lend_out", ContactName: "Raw cents", Principal: 100, LendDate: "2026-11-06",
				})
				if err != nil {
					t.Fatal(err)
				}
				if _, err := svc.RecordRepayment(lending.ID, userID, RecordRepaymentRequest{
					Amount: 0.02, RecordDate: "2026-11-06", AccountID: &accountID, CreateTransaction: true,
				}); err != nil {
					t.Fatal(err)
				}
				db := repos.Transaction.DB()
				if err := db.Exec(fmt.Sprintf("UPDATE lendings SET %s = ? WHERE id = ?", column),
					int64(7_036_874_417_766_401), lending.ID).Error; err != nil {
					t.Fatal(err)
				}
				before := lendingIntegerSnapshot(t, db, userID)
				if undo {
					err = txSvc.Delete(findLendingTransactionIDs(t, repos, userID, lending.ID)[0], userID)
				} else {
					_, err = svc.RecordRepayment(lending.ID, userID, RecordRepaymentRequest{
						IdempotencyKey: "raw-cent", Amount: 0.02, RecordDate: "2026-11-06",
						AccountID: &accountID, CreateTransaction: true,
					})
				}
				if err == nil {
					t.Error("lossy legacy Scan authorized a replacement of raw SQL cents")
				}
				lendingIntegerUnchanged(t, db, userID, before)
			})
		}
	}
}

func TestLendingIntegerUndoRejectsUnverifiedHistory(t *testing.T) {
	for _, target := range []string{"missing-owned-lending", "transaction-amount"} {
		t.Run(target, func(t *testing.T) {
			txSvc, repos, userID := newTransactionTestService(t)
			svc := newLendingTestService(repos)
			accountID := createAccountForTest(t, repos, userID, 1000)
			lending, err := svc.Create(userID, CreateLendingRequest{
				Type: "lend_out", ContactName: "Historical", Principal: 100, LendDate: "2026-11-06",
			})
			if err != nil {
				t.Fatal(err)
			}
			if _, err := svc.RecordRepayment(lending.ID, userID, RecordRepaymentRequest{
				Amount: 0.02, RecordDate: "2026-11-06", AccountID: &accountID, CreateTransaction: true,
			}); err != nil {
				t.Fatal(err)
			}
			txID := findLendingTransactionIDs(t, repos, userID, lending.ID)[0]
			db := repos.Transaction.DB()
			if target == "missing-owned-lending" {
				other := &model.User{Username: "historical-owner", PasswordHash: "hash"}
				if err := repos.User.Create(other); err != nil {
					t.Fatal(err)
				}
				err = db.Exec("UPDATE lendings SET user_id = ? WHERE id = ?", other.ID, lending.ID).Error
			} else {
				err = db.Exec("UPDATE transactions SET amount_cents = ? WHERE id = ?",
					int64(7_036_874_417_766_401), txID).Error
			}
			if err != nil {
				t.Fatal(err)
			}
			before := lendingIntegerSnapshot(t, db, userID)
			if err := txSvc.Delete(txID, userID); err == nil {
				t.Error("unverified history produced a new account balance")
			}
			lendingIntegerUnchanged(t, db, userID, before)
		})
	}
}

func TestLendingIntegerLateFailureRollsBackAndRetriesOriginalIntent(t *testing.T) {
	for _, operation := range []string{"create", "repay", "undo"} {
		t.Run(operation, func(t *testing.T) {
			txSvc, repos, userID := newTransactionTestService(t)
			svc := newLendingTestService(repos)
			accountID := createAccountForTest(t, repos, userID, 1000)
			db := repos.Transaction.DB()
			createReq := CreateLendingRequest{IdempotencyKey: "late-create", Type: "lend_out", ContactName: "Late failure",
				Principal: 100, LendDate: "2026-11-06", AccountID: &accountID, CreateTransaction: operation == "create"}
			var lending *model.Lending
			var err error
			if operation != "create" {
				lending, err = svc.Create(userID, createReq)
				if err != nil {
					t.Fatal(err)
				}
			}
			repayReq := RecordRepaymentRequest{IdempotencyKey: "late-repayment", Amount: 20,
				RecordDate: "2026-11-06", AccountID: &accountID, CreateTransaction: true}
			var txID string
			if operation == "undo" {
				if _, err := svc.RecordRepayment(lending.ID, userID, repayReq); err != nil {
					t.Fatal(err)
				}
				txID = findLendingTransactionIDs(t, repos, userID, lending.ID)[0]
			}
			triggerEvent, callbackTable := "BEFORE UPDATE OF current_balance_cents ON accounts", "accounts"
			if operation == "repay" {
				triggerEvent, callbackTable = "BEFORE INSERT ON lending_records", "lending_records"
			}
			if operation == "undo" {
				triggerEvent, callbackTable = "BEFORE UPDATE OF deleted_at ON transactions", "transactions"
			}
			if err := db.Exec("CREATE TRIGGER lending_integer_late " + triggerEvent +
				" BEGIN SELECT RAISE(ABORT, 'lending integer late failure'); END").Error; err != nil {
				t.Fatal(err)
			}
			observed := false
			observer := func(txdb *gorm.DB) {
				if txdb.Statement.Schema == nil || txdb.Statement.Schema.Table != callbackTable {
					return
				}
				observed = true
				stage := lendingIntegerSnapshot(t, txdb, userID)
				if len(stage["transactions"]) != 1 || len(stage["account_logs"]) == 0 || len(stage["repayment_requests"]) == 0 {
					t.Errorf("late boundary did not observe staged transaction, log and claim: %#v", stage)
				}
				if operation == "repay" {
					if got := lendingIntegerRaw(t, txdb, "SELECT current_balance_cents FROM accounts WHERE id = ?", accountID); got != 102000 {
						t.Errorf("repayment did not stage account mutation before failure: %d", got)
					}
					if got := lendingIntegerRaw(t, txdb, "SELECT total_repaid_cents FROM lendings WHERE id = ?", lending.ID); got != 2000 {
						t.Errorf("repayment did not stage lending mutation before failure: %d", got)
					}
				}
				if operation == "undo" {
					if got := lendingIntegerRaw(t, txdb, "SELECT total_repaid_cents FROM lendings WHERE id = ?", lending.ID); got != 0 {
						t.Errorf("undo did not stage lending reversal before failure: %d", got)
					}
					if got := lendingIntegerRaw(t, txdb, "SELECT COUNT(*) FROM lending_records WHERE deleted_at IS NOT NULL"); got != 1 {
						t.Errorf("undo did not stage repayment-record deletion: %d", got)
					}
				}
			}
			callbackName := "test:lending_integer_late"
			remove := func() {}
			switch operation {
			case "create":
				err = db.Callback().Update().Before("gorm:update").Register(callbackName, observer)
				remove = func() { _ = db.Callback().Update().Remove(callbackName) }
			case "repay":
				err = db.Callback().Create().Before("gorm:create").Register(callbackName, observer)
				remove = func() { _ = db.Callback().Create().Remove(callbackName) }
			case "undo":
				err = db.Callback().Delete().Before("gorm:delete").Register(callbackName, observer)
				remove = func() { _ = db.Callback().Delete().Remove(callbackName) }
			}
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(remove)
			execute := func() error {
				switch operation {
				case "create":
					var result *model.Lending
					result, err = svc.Create(userID, createReq)
					if err == nil {
						lending = result
					}
					return err
				case "repay":
					_, err := svc.RecordRepayment(lending.ID, userID, repayReq)
					return err
				default:
					return txSvc.Delete(txID, userID)
				}
			}
			before := lendingIntegerSnapshot(t, db, userID)
			if err := execute(); err == nil || !strings.Contains(err.Error(), "lending integer late failure") {
				t.Fatalf("did not reach injected SQLite failure: %v", err)
			}
			if !observed {
				t.Fatal("late-stage observer was not reached")
			}
			lendingIntegerUnchanged(t, db, userID, before)
			remove()
			if err := db.Exec("DROP TRIGGER lending_integer_late").Error; err != nil {
				t.Fatal(err)
			}
			if err := execute(); err != nil {
				t.Fatalf("original key/payload or transaction could not retry: %v", err)
			}
			if operation != "undo" {
				committed := lendingIntegerSnapshot(t, db, userID)
				if err := execute(); err != nil {
					t.Fatalf("committed request did not replay: %v", err)
				}
				lendingIntegerUnchanged(t, db, userID, committed)
			}
		})
	}
}

func TestLendingIntegerHistoricalReplayAndLegacyPayloadStayStable(t *testing.T) {
	_, repos, userID := newTransactionTestService(t)
	svc := newLendingTestService(repos)
	req := CreateLendingRequest{IdempotencyKey: "legacy-create", Type: "lend_out", ContactName: "Legacy",
		Principal: 35184372088832.125, LendDate: "2026-11-06"}
	lending, err := svc.Create(userID, req)
	if err != nil {
		t.Fatal(err)
	}
	db := repos.Transaction.DB()
	if principal := lendingIntegerRaw(t, db, "SELECT principal_cents FROM lendings WHERE id = ?", lending.ID); principal != 3_518_437_208_883_214 {
		t.Fatalf("legacy two-step normalization changed: %d", principal)
	}
	body := `{"idempotency_key":"legacy-create","type":"lend_out","contact_name":"Legacy","contact_phone":"","contact_remark":"","principal":35184372088832.14,"interest_rate":null,"lend_date":"2026-11-06","due_date":null,"account_id":null,"remark":"","evidence":"","create_transaction":false}`
	digest := sha256.Sum256([]byte(body))
	var claim model.RepaymentRequest
	if err := db.First(&claim, "user_id = ? AND operation = ?", userID, "lending_create").Error; err != nil {
		t.Fatal(err)
	}
	if claim.PayloadHash != hex.EncodeToString(digest[:]) {
		t.Fatalf("legacy creation payload hash changed: %s", claim.PayloadHash)
	}
	repayReq := RecordRepaymentRequest{IdempotencyKey: "legacy-repay", Amount: req.Principal, RecordDate: "2026-11-06"}
	if _, err := svc.RecordRepayment(lending.ID, userID, repayReq); err != nil {
		t.Fatal(err)
	}
	if paid := lendingIntegerRaw(t, db, "SELECT total_repaid_cents FROM lendings WHERE id = ?", lending.ID); paid != 3_518_437_208_883_214 {
		t.Fatalf("legacy repayment SQL cents changed: %d", paid)
	}
	if amount := lendingIntegerRaw(t, db, "SELECT amount_cents FROM lending_records WHERE lending_id = ?", lending.ID); amount != 3_518_437_208_883_214 {
		t.Fatalf("legacy repayment record cents changed: %d", amount)
	}
	repaymentBody := `{"idempotency_key":"legacy-repay","amount":35184372088832.14,"record_date":"2026-11-06","account_id":null,"remark":"","evidence":"","create_transaction":false}`
	repaymentDigest := sha256.Sum256([]byte(repaymentBody))
	claim = model.RepaymentRequest{}
	if err := db.First(&claim, "user_id = ? AND operation = ?", userID, "lending").Error; err != nil {
		t.Fatal(err)
	}
	if claim.PayloadHash != hex.EncodeToString(repaymentDigest[:]) {
		t.Fatalf("legacy repayment payload hash changed: %s", claim.PayloadHash)
	}
	if err := db.Exec("UPDATE lendings SET current_balance_cents = ?, total_repaid_cents = ? WHERE id = ?",
		int64(7_036_874_417_766_401), int64(9_007_199_254_740_000), lending.ID).Error; err != nil {
		t.Fatal(err)
	}
	before := lendingIntegerSnapshot(t, db, userID)
	if replay, err := svc.Create(userID, req); err != nil || replay.ID != lending.ID {
		t.Fatalf("historical creation must replay before new validation: %+v, %v", replay, err)
	}
	if _, err := svc.RecordRepayment(lending.ID, userID, repayReq); err != nil {
		t.Fatalf("historical repayment must replay before new validation: %v", err)
	}
	req.Principal = 1
	if _, err := svc.Create(userID, req); !errors.Is(err, ErrTransactionIdempotencyConflict) {
		t.Fatalf("changed creation payload must conflict: %v", err)
	}
	repayReq.Amount = 1
	if _, err := svc.RecordRepayment(lending.ID, userID, repayReq); !errors.Is(err, ErrIdempotencyConflict) {
		t.Fatalf("changed repayment payload must conflict: %v", err)
	}
	lendingIntegerUnchanged(t, db, userID, before)
}

func TestLendingIntegerPreservesStandaloneSettlementAndLegacyClamp(t *testing.T) {
	for _, kind := range []string{"lend_out", "borrow_in"} {
		t.Run(kind, func(t *testing.T) {
			txSvc, repos, userID := newTransactionTestService(t)
			svc := newLendingTestService(repos)
			lending, err := svc.Create(userID, CreateLendingRequest{
				Type: kind, ContactName: "Standalone", Principal: 0.03, LendDate: "2026-11-06", CreateTransaction: true,
			})
			if err != nil {
				t.Fatal(err)
			}
			for _, amount := range []money.Amount{0.02, 0.01} {
				if _, err := svc.RecordRepayment(lending.ID, userID, RecordRepaymentRequest{
					Amount: amount, RecordDate: "2026-11-06", CreateTransaction: true,
				}); err != nil {
					t.Fatal(err)
				}
			}
			db := repos.Transaction.DB()
			summary, err := svc.GetSummary(userID)
			if err != nil || summary.TotalLendOut.Cents()+summary.TotalBorrowIn.Cents() != 3 ||
				summary.SettledLendOut+summary.SettledBorrowIn != 1 || summary.NetLending != 0 {
				t.Fatalf("standalone exact-cent settlement changed: %+v, %v", summary, err)
			}
			if got := lendingIntegerRaw(t, db, "SELECT COUNT(*) FROM transactions WHERE user_id = ?", userID); got != 0 {
				t.Fatal("optional account unexpectedly created a transaction")
			}
			if err := db.Exec("UPDATE lendings SET current_balance_cents = ? WHERE id = ?",
				int64(7_036_874_417_766_401), lending.ID).Error; err != nil {
				t.Fatal(err)
			}
			if summary, err := svc.GetSummary(userID); err != nil || summary == nil || summary.NetLending != 0 {
				t.Fatalf("settled historical balance should stay excluded from active totals: %+v, %v", summary, err)
			}
			accountID := createAccountForTest(t, repos, userID, 1000)
			linked, err := svc.Create(userID, CreateLendingRequest{
				Type: kind, ContactName: "Clamp", Principal: 100, LendDate: "2026-11-06",
			})
			if err != nil {
				t.Fatal(err)
			}
			if _, err := svc.RecordRepayment(linked.ID, userID, RecordRepaymentRequest{
				Amount: 20, RecordDate: "2026-11-06", AccountID: &accountID, CreateTransaction: true,
			}); err != nil {
				t.Fatal(err)
			}
			if err := db.Exec("UPDATE lendings SET total_repaid_cents = 0 WHERE id = ?", linked.ID).Error; err != nil {
				t.Fatal(err)
			}
			if err := txSvc.Delete(findLendingTransactionIDs(t, repos, userID, linked.ID)[0], userID); err != nil {
				t.Fatalf("valid legacy total clamp stopped working: %v", err)
			}
			if paid := lendingIntegerRaw(t, db, "SELECT total_repaid_cents FROM lendings WHERE id = ?", linked.ID); paid != 0 {
				t.Fatalf("legacy clamp total=%d, want 0", paid)
			}
			if balance := lendingIntegerRaw(t, db, "SELECT current_balance_cents FROM lendings WHERE id = ?", linked.ID); balance != 10000 {
				t.Fatalf("legacy clamp balance=%d, want 10000", balance)
			}
		})
	}
}

func TestLendingIntegerLegacyClampPrecedesDecimalBridge(t *testing.T) {
	for _, initial := range []bool{true, false} {
		t.Run(fmt.Sprintf("initial=%t", initial), func(t *testing.T) {
			txSvc, repos, userID := newTransactionTestService(t)
			svc := newLendingTestService(repos)
			accountID := createAccountForTest(t, repos, userID, 0)
			lending, err := svc.Create(userID, CreateLendingRequest{
				Type: "lend_out", ContactName: "Legacy clamp", Principal: 70368744177664.02,
				LendDate: "2026-11-06", AccountID: &accountID, CreateTransaction: initial,
			})
			if err != nil {
				t.Fatal(err)
			}
			column := "current_balance_cents"
			wantBalance := int64(0)
			if !initial {
				if _, err := svc.RecordRepayment(lending.ID, userID, RecordRepaymentRequest{
					Amount: 70368744177664.02, RecordDate: "2026-11-06", AccountID: &accountID, CreateTransaction: true,
				}); err != nil {
					t.Fatal(err)
				}
				column, wantBalance = "total_repaid_cents", 7_036_874_417_766_402
			}
			db := repos.Transaction.DB()
			if err := db.Exec(fmt.Sprintf("UPDATE lendings SET %s = 1 WHERE id = ?", column), lending.ID).Error; err != nil {
				t.Fatal(err)
			}
			if err := txSvc.Delete(findLendingTransactionIDs(t, repos, userID, lending.ID)[0], userID); err != nil {
				t.Fatalf("valid clamped result must not bridge its discarded negative intermediate: %v", err)
			}
			if got := lendingIntegerRaw(t, db, "SELECT current_balance_cents FROM lendings WHERE id = ?", lending.ID); got != wantBalance {
				t.Fatalf("clamped balance=%d, want %d", got, wantBalance)
			}
			if got := lendingIntegerRaw(t, db, "SELECT total_repaid_cents FROM lendings WHERE id = ?", lending.ID); got != 0 {
				t.Fatalf("clamped total=%d", got)
			}
			if got := lendingIntegerRaw(t, db, "SELECT current_balance_cents FROM accounts WHERE id = ?", accountID); got != 0 {
				t.Fatalf("cash was not restored: %d", got)
			}
		})
	}
}

func TestLendingIntegerRepresentableCentBelowBoundaryRemainsAllowed(t *testing.T) {
	_, repos, userID := newTransactionTestService(t)
	svc := newLendingTestService(repos)
	lending, err := svc.Create(userID, CreateLendingRequest{
		Type: "lend_out", ContactName: "Representable cent", Principal: 1, LendDate: "2026-11-06",
	})
	if err != nil {
		t.Fatal(err)
	}
	db := repos.Transaction.DB()
	if err := db.Exec("UPDATE lendings SET current_balance_cents = ? WHERE id = ?",
		int64(7_036_874_417_766_400), lending.ID).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := svc.RecordRepayment(lending.ID, userID, RecordRepaymentRequest{Amount: 0.01, RecordDate: "2026-11-06"}); err != nil {
		t.Fatalf("exactly representable final cent was rejected: %v", err)
	}
	if got := lendingIntegerRaw(t, db, "SELECT current_balance_cents FROM lendings WHERE id = ?", lending.ID); got != 7_036_874_417_766_399 {
		t.Fatalf("exactly representable remaining cents=%d", got)
	}
}
