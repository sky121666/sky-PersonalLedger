package service

import (
	"errors"
	"math"
	"sync"
	"testing"

	"github.com/sky/personal-ledger/internal/finance"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
	"github.com/sky/personal-ledger/internal/repository"
	"gorm.io/gorm"
)

func TestMoneyNormalizationPreservesInvalidState(t *testing.T) {
	for _, invalid := range []money.Amount{money.Amount(math.NaN()), money.Amount(math.Inf(1)), money.Amount(1e100)} {
		if roundMoney(invalid).IsValid() {
			t.Error("normalization silently turned invalid money into valid zero")
		}
	}
}

func TestFinanceLegacyRawAmountKeepsTransactionBalanceAndLogCents(t *testing.T) {
	for _, kind := range []string{"income", "expense"} {
		svc, repos, user := newTransactionTestService(t)
		id := createAccountForTest(t, repos, user, 0)
		row, err := svc.Create(user, CreateTransactionRequest{
			Type: kind, Amount: 35184372088832.125, AccountID: id,
			TransactionDate: "2026-11-06", IdempotencyKey: "legacy-raw-amount",
		})
		if err != nil {
			t.Fatal(err)
		}
		wantBalance := int64(3518437208883214)
		if kind == "expense" {
			wantBalance = -wantBalance
		}
		db := repos.Account.DB()
		var amount, balance, logAfter int64
		for _, query := range []struct {
			sql    string
			id     string
			target *int64
		}{
			{"SELECT amount_cents FROM transactions WHERE id = ?", row.ID, &amount},
			{"SELECT current_balance_cents FROM accounts WHERE id = ?", id, &balance},
			{"SELECT balance_after_cents FROM account_logs WHERE transaction_id = ?", row.ID, &logAfter},
		} {
			if err := db.Raw(query.sql, query.id).Scan(query.target).Error; err != nil {
				t.Fatal(err)
			}
		}
		if amount != 3518437208883214 || balance != wantBalance || logAfter != wantBalance {
			t.Fatalf("%s cents disagree: transaction=%d balance=%d log=%d", kind, amount, balance, logAfter)
		}
	}
}

func TestPaidDeltaRejectsInvalidMoneyWithoutWrite(t *testing.T) {
	_, repos, user := newTransactionTestService(t)
	id := createAccountForTest(t, repos, user, 0)
	db := repos.Account.DB()
	err := db.Model(&model.Account{}).Where("id = ?", id).
		Update("total_paid_cents", roundedTotalPaidDelta(db, money.Amount(math.NaN()))).Error
	if err == nil {
		t.Fatal("invalid cumulative-payment delta was silently accepted")
	}
	account, err := repos.Account.GetByID(id)
	if err != nil || account.TotalPaid != 0 {
		t.Fatalf("rejected delta changed paid total: %v, %v", account, err)
	}
}

func TestBalanceMutationRejectsInvalidDeltaWithoutWrite(t *testing.T) {
	for name, delta := range map[string]money.Amount{
		"nan": money.Amount(math.NaN()), "infinity": money.Amount(math.Inf(1)),
		"outside-range": money.Amount(1e100),
	} {
		t.Run(name, func(t *testing.T) {
			svc, repos, user := newTransactionTestService(t)
			id := createAccountForTest(t, repos, user, 12.34)
			if err := svc.updateAccountBalanceTx(repos.Account.DB(), user, id, delta); err == nil {
				t.Error("invalid delta accepted")
			}
			var cents int64
			if err := repos.Account.DB().Raw("SELECT current_balance_cents FROM accounts WHERE id = ?", id).Scan(&cents).Error; err != nil || cents != 1234 {
				t.Fatalf("stored cents = %d, err=%v; want unchanged 1234", cents, err)
			}
		})
	}
}

func TestBalanceMutationPreservesOwnerAndOuterRollback(t *testing.T) {
	svc, repos, user := newTransactionTestService(t)
	id := createAccountForTest(t, repos, user, 12.34)
	db := repos.Account.DB()
	if err := svc.updateAccountBalanceTx(db, user+1, id, 1); !errors.Is(err, ErrAccountNotFound) {
		t.Fatalf("other owner update: %v", err)
	}
	rollback := errors.New("failure after balance mutation")
	err := financeWriteTransaction(db, func(tx *gorm.DB) error {
		if err := svc.updateAccountBalanceTx(tx, user, id, 1); err != nil {
			return err
		}
		return rollback
	})
	if !errors.Is(err, rollback) {
		t.Fatalf("transaction result: %v", err)
	}
	account, err := repos.Account.GetByID(id)
	if err != nil || account.CurrentBalance != 12.34 {
		t.Fatalf("owner/rollback changed balance: %v, %v", account, err)
	}
}

func TestBalanceMutationConcurrentAdaptersConserveCents(t *testing.T) {
	svc, repos, user := newTransactionTestService(t)
	id := createAccountForTest(t, repos, user, 0)
	var wg sync.WaitGroup
	errs := make(chan error, 20)
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			write := financeWriteTransaction
			if i%2 == 0 {
				write = repository.FinanceWriteTransaction
			}
			errs <- write(repos.Account.DB(), func(tx *gorm.DB) error {
				return svc.updateAccountBalanceTx(tx, user, id, 0.01)
			})
		}(i)
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatal(err)
		}
	}
	account, err := repos.Account.GetByID(id)
	if err != nil || account.CurrentBalance != 0.20 {
		t.Fatalf("concurrent cents not conserved: %v, %v", account, err)
	}
}

func TestBalanceMutationLastCentAndZeroDelta(t *testing.T) {
	for _, sign := range []int64{1, -1} {
		svc, repos, user := newTransactionTestService(t)
		id := createAccountForTest(t, repos, user, 0)
		db := repos.Account.DB()
		if err := db.Exec("UPDATE accounts SET current_balance_cents = ? WHERE id = ?", sign*9007199254740990, id).Error; err != nil {
			t.Fatal(err)
		}
		if err := svc.updateAccountBalanceTx(db, user, id, money.Amount(sign)*0.01); err != nil {
			t.Fatalf("last supported cent rejected: %v", err)
		}
		if err := svc.updateAccountBalanceTx(db, user, id, 0); err != nil {
			t.Fatalf("valid zero delta rejected: %v", err)
		}
		if err := svc.updateAccountBalanceTx(db, user, id, money.Amount(sign)*0.01); err == nil {
			t.Fatal("one cent beyond supported range accepted")
		}
		var got int64
		if err := db.Raw("SELECT current_balance_cents FROM accounts WHERE id = ?", id).Scan(&got).Error; err != nil || got != sign*9007199254740991 {
			t.Fatalf("exact boundary = %d, %v", got, err)
		}
	}
}

func TestBalanceMutationConcurrentLastCentAllowsOneWriter(t *testing.T) {
	svc, repos, user := newTransactionTestService(t)
	id := createAccountForTest(t, repos, user, 0)
	db := repos.Account.DB()
	if err := db.Exec("UPDATE accounts SET current_balance_cents = ? WHERE id = ?", int64(9007199254740990), id).Error; err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	errs := make(chan error, 12)
	for i := 0; i < 12; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			// Deliberately call the atomic primitive without the SQLite process
			// mutex: the SQL predicate itself must prevent a stale range check.
			errs <- svc.updateAccountBalanceTx(db, user, id, 0.01)
		}()
	}
	wg.Wait()
	close(errs)
	succeeded := 0
	for err := range errs {
		if err == nil {
			succeeded++
		} else if !errors.Is(err, finance.ErrBalanceRange) {
			t.Fatalf("unexpected concurrent writer failure: %v", err)
		}
	}
	var cents int64
	if err := db.Raw("SELECT current_balance_cents FROM accounts WHERE id = ?", id).Scan(&cents).Error; err != nil || cents != 9007199254740991 || succeeded != 1 {
		t.Fatalf("concurrent boundary: successes=%d, cents=%d, err=%v", succeeded, cents, err)
	}
}

func TestBalanceMutationRejectsOverflowWithoutWrite(t *testing.T) {
	for _, sign := range []int64{1, -1} {
		svc, repos, user := newTransactionTestService(t)
		id := createAccountForTest(t, repos, user, 0)
		before := sign * (1<<53 - 1)
		if err := repos.Account.DB().Exec("UPDATE accounts SET current_balance_cents = ? WHERE id = ?", before, id).Error; err != nil {
			t.Fatal(err)
		}
		if err := svc.updateAccountBalanceTx(repos.Account.DB(), user, id, money.Amount(sign)); err == nil {
			t.Error("overflowing balance update accepted")
		}
		var after int64
		if err := repos.Account.DB().Raw("SELECT current_balance_cents FROM accounts WHERE id = ?", id).Scan(&after).Error; err != nil || after != before {
			t.Fatalf("stored cents = %d, err=%v; want unchanged %d", after, err, before)
		}
	}
}
