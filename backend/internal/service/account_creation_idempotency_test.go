package service

import (
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"testing"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/repository"
	"gorm.io/gorm"
)

func accountCreationRequest(t *testing.T, key string) CreateAccountRequest {
	t.Helper()
	var req CreateAccountRequest
	raw, err := json.Marshal(map[string]any{
		"idempotency_key": key, "name": "Retry wallet", "type": "cash", "initial_balance": 125,
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(raw, &req); err != nil {
		t.Fatal(err)
	}
	return req
}

func assertAccountCreationCounts(t *testing.T, r *repository.Repositories, owner uint, accounts, transactions, intents int64) {
	t.Helper()
	for _, check := range []struct {
		row  any
		want int64
	}{
		{&model.Account{}, accounts},
		{&model.Transaction{}, transactions},
		{&model.RepaymentRequest{}, intents},
	} {
		var count int64
		if err := r.Account.DB().Model(check.row).Where("user_id = ?", owner).Count(&count).Error; err != nil {
			t.Fatal(err)
		}
		if count != check.want {
			t.Errorf("%T count = %d, want %d", check.row, count, check.want)
		}
	}
}

func TestAccountCreationRetryAfterLostResponse(t *testing.T) {
	_, r, owner := newTransactionTestService(t)
	req := accountCreationRequest(t, "account-lost-response")
	first, err := NewAccountService(r.Account).Create(owner, req)
	if err != nil {
		t.Fatal(err)
	}
	// The caller loses the response; a fresh service must recover from the DB.
	replayed, err := NewAccountService(r.Account).Create(owner, req)
	if err != nil {
		t.Fatal(err)
	}
	if replayed.ID != first.ID {
		t.Errorf("lost response retry created another account: %s != %s", replayed.ID, first.ID)
	}
	if replayed.InitialBalance != 125 || replayed.CurrentBalance != 125 {
		t.Errorf("retry balances = %v/%v, want 125/125", replayed.InitialBalance, replayed.CurrentBalance)
	}
	assertAccountCreationCounts(t, r, owner, 1, 1, 1)
}

func TestAccountCreationRejectsChangedPayload(t *testing.T) {
	_, r, owner := newTransactionTestService(t)
	s := NewAccountService(r.Account)
	req := accountCreationRequest(t, "account-conflict")
	if _, err := s.Create(owner, req); err != nil {
		t.Fatal(err)
	}
	req.InitialBalance = 200
	if _, err := s.Create(owner, req); !errors.Is(err, ErrTransactionIdempotencyConflict) {
		t.Errorf("changed payload error = %v, want idempotency conflict", err)
	}
	assertAccountCreationCounts(t, r, owner, 1, 1, 1)
}

func TestAccountCreationSeparatesOwnersAndNewIntents(t *testing.T) {
	_, r, owner := newTransactionTestService(t)
	s := NewAccountService(r.Account)
	other := &model.User{Username: "other-account-owner", PasswordHash: "synthetic"}
	if err := r.User.Create(other); err != nil {
		t.Fatal(err)
	}
	first, err := s.Create(owner, accountCreationRequest(t, "shared-account-key"))
	if err != nil {
		t.Fatal(err)
	}
	second, err := s.Create(other.ID, accountCreationRequest(t, "shared-account-key"))
	if err != nil || second.ID == first.ID || second.UserID != other.ID {
		t.Fatalf("other owner's request collided: account=%v err=%v", second, err)
	}
	next, err := s.Create(owner, accountCreationRequest(t, "different-account-key"))
	if err != nil || next.ID == first.ID {
		t.Fatalf("equal content under new key was collapsed: account=%v err=%v", next, err)
	}
	assertAccountCreationCounts(t, r, owner, 2, 2, 2)
	assertAccountCreationCounts(t, r, other.ID, 1, 1, 1)
}

func TestAccountCreationWithoutKeyRemainsCompatible(t *testing.T) {
	_, r, owner := newTransactionTestService(t)
	s := NewAccountService(r.Account)
	req := accountCreationRequest(t, "")
	for range 2 {
		if _, err := s.Create(owner, req); err != nil {
			t.Fatal(err)
		}
	}
	assertAccountCreationCounts(t, r, owner, 2, 2, 0)
	if _, err := s.Create(owner, accountCreationRequest(t, strings.Repeat("a", 129))); !errors.Is(err, ErrInvalidIdempotencyKey) {
		t.Fatalf("oversized key error = %v", err)
	}
	assertAccountCreationCounts(t, r, owner, 2, 2, 0)
}

func TestAccountCreationReplayKeepsCurrentStateAndDoesNotRecreateDeletedResult(t *testing.T) {
	_, r, owner := newTransactionTestService(t)
	s := NewAccountService(r.Account)
	req := accountCreationRequest(t, "current-state")
	req.InitialBalance = 0
	first, err := s.Create(owner, req)
	if err != nil {
		t.Fatal(err)
	}
	if err := r.Account.DB().Model(&model.Account{}).Where("id = ?", first.ID).
		Updates(map[string]any{"name": "Renamed", "current_balance_cents": 2300, "is_archived": true}).Error; err != nil {
		t.Fatal(err)
	}
	replayed, err := s.Create(owner, req)
	if err != nil || replayed.Name != "Renamed" || replayed.CurrentBalance != 23 || !replayed.IsArchived {
		t.Fatalf("retry overwrote later state: account=%v err=%v", replayed, err)
	}
	if err := r.Account.DB().Delete(&model.Account{}, "id = ?", first.ID).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := s.Create(owner, req); !errors.Is(err, ErrCreationRequestUnavailable) {
		t.Fatalf("deleted result replay error = %v", err)
	}
	assertAccountCreationCounts(t, r, owner, 0, 0, 1)
}

func TestAccountCreationRollsBackIntentWithInitialBalanceFailure(t *testing.T) {
	_, r, owner := newTransactionTestService(t)
	s := NewAccountService(r.Account)
	req := accountCreationRequest(t, "rolled-back-account")
	forced := errors.New("synthetic opening balance write failure")
	db := r.Account.DB()
	const callback = "account_creation:fail_opening_balance"
	if err := db.Callback().Create().Before("gorm:create").Register(callback, func(tx *gorm.DB) {
		if tx.Statement.Table == "transactions" {
			tx.AddError(forced)
		}
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Callback().Create().Remove(callback) })
	if _, err := s.Create(owner, req); !errors.Is(err, forced) {
		t.Fatalf("injected failure = %v", err)
	}
	assertAccountCreationCounts(t, r, owner, 0, 0, 0)
	if err := db.Callback().Create().Remove(callback); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Create(owner, req); err != nil {
		t.Fatal(err)
	}
	assertAccountCreationCounts(t, r, owner, 1, 1, 1)
}

func TestAccountCreationConcurrentRetry(t *testing.T) {
	_, r, owner := newTransactionTestService(t)
	req := accountCreationRequest(t, "concurrent-account")
	var wg sync.WaitGroup
	ids := make(chan string, 4)
	for range 4 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			account, err := NewAccountService(r.Account).Create(owner, req)
			if err != nil {
				t.Error(err)
				return
			}
			ids <- account.ID
		}()
	}
	wg.Wait()
	close(ids)
	first := ""
	for id := range ids {
		if first != "" && id != first {
			t.Error("concurrent retry created another account")
		}
		first = id
	}
	assertAccountCreationCounts(t, r, owner, 1, 1, 1)
}

func TestAccountCreationManagedRetrySeedsOnce(t *testing.T) {
	_, r, owner := newTransactionTestService(t)
	req := accountCreationRequest(t, "managed-account")
	req.Type = "credit"
	req.DebtTrackingMode = model.DebtModeManaged
	for range 2 {
		account, err := NewAccountService(r.Account).Create(owner, req)
		if err != nil {
			t.Fatal(err)
		}
		if account.UnplannedDebt != 125 || account.CurrentBalance != 125 {
			t.Fatalf("managed opening = %#v", account)
		}
	}
	assertAccountCreationCounts(t, r, owner, 1, 1, 1)
	var operations int64
	if err := r.Account.DB().Model(&model.DebtOperation{}).Where("user_id = ?", owner).Count(&operations).Error; err != nil {
		t.Fatal(err)
	}
	if operations != 1 {
		t.Fatalf("managed opening operations = %d, want 1", operations)
	}
}
