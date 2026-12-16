package service

import (
	"errors"
	"testing"

	"github.com/sky/personal-ledger/internal/model"
)

func TestAccountAdjustmentConcurrentReplayAndRollback(t *testing.T) {
	_, r, user := newTransactionTestService(t)
	s := NewAccountService(r.Account)
	a, err := s.Create(user, CreateAccountRequest{Name: "Wallet", Type: "cash"})
	if err != nil {
		t.Fatal(err)
	}
	req := AccountAdjustmentRequest{0, 12.34, " 核对钱包 ", "request"}
	results := make(chan string, 2)
	for range 2 {
		go func() {
			result, err := s.AdjustBalance(a.ID, user, req)
			if err != nil {
				t.Error(err)
				results <- ""
				return
			}
			results <- result.LogID
		}()
	}
	if x, y := <-results, <-results; x == "" || x != y {
		t.Fatalf("receipts %s %s", x, y)
	}
	db := r.Account.DB()
	var logs []model.AccountLog
	if err := db.Find(&logs, "account_id = ?", a.ID).Error; err != nil || len(logs) != 1 || logs[0].Remark != "核对钱包" || logs[0].Amount != 12.34 || logs[0].Type != "adjustment" {
		t.Fatalf("%v %v", logs, err)
	}
	assertAccountCreationCounts(t, r, user, 1, 0, 0)
	req.Reason = "不同"
	if _, err := s.AdjustBalance(a.ID, user, req); !errors.Is(err, ErrTransactionIdempotencyConflict) {
		t.Fatal(err)
	}
	req.RequestID = "next"
	if _, err := s.AdjustBalance(a.ID, user, req); !errors.Is(err, ErrAdjustmentStale) {
		t.Fatal(err)
	}
	req.ExpectedBalance, req.ActualBalance = 12.34, 0
	if err := db.Exec("CREATE TRIGGER fail_log BEFORE INSERT ON account_logs BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END").Error; err != nil {
		t.Fatal(err)
	}
	if _, err := s.AdjustBalance(a.ID, user, req); err == nil {
		t.Fatal("log failure accepted")
	}
	got, err := s.GetByID(a.ID, user)
	if err != nil || got.CurrentBalance != 12.34 {
		t.Fatalf("%v %v", got, err)
	}
}

func TestAccountAdjustmentEligibility(t *testing.T) {
	_, r, user := newTransactionTestService(t)
	s := NewAccountService(r.Account)
	for _, kind := range []string{"cash", "credit", "payable", "receivable", "mortgage", "loan", "huabei", "baitiao", "unknown"} {
		a := model.Account{ID: kind, UserID: user, Name: kind, Type: kind, IsArchived: kind == "cash"}
		if err := r.Account.DB().Create(&a).Error; err != nil {
			t.Fatal(err)
		}
		if _, err := s.AdjustBalance(a.ID, user, AccountAdjustmentRequest{0, 1, "test", kind}); !errors.Is(err, ErrAdjustmentUnavailable) {
			t.Fatalf("%s: %v", kind, err)
		}
	}
}

func TestAccountAdjustmentExactBoundaries(t *testing.T) {
	_, r, user := newTransactionTestService(t)
	s := NewAccountService(r.Account)
	if err := r.Account.CreateBatch([]model.Account{
		{ID: "large", Name: "Large", Type: "cash", UserID: user, CurrentBalance: 60000000000000},
		{ID: "small", Name: "Small", Type: "cash", UserID: user},
	}); err != nil {
		t.Fatal(err)
	}
	for _, item := range []struct {
		id  string
		req AccountAdjustmentRequest
	}{
		{"large", AccountAdjustmentRequest{60000000000000, -60000000000000, "差额超限", "delta"}},
		{"small", AccountAdjustmentRequest{0, 60000000000000, "汇总超限", "total"}},
		{"small", AccountAdjustmentRequest{0, 1.001, "不足整分", "precision"}},
		{"small", AccountAdjustmentRequest{0, 1, "清点", " "}},
	} {
		if _, err := s.AdjustBalance(item.id, user, item.req); !errors.Is(err, ErrInvalidAdjustment) {
			t.Fatalf("%s: %v", item.req.Reason, err)
		}
	}
	if got, err := s.GetByID("small", user); err != nil || got.CurrentBalance != 0 {
		t.Fatalf("partial adjustment: %v %v", got, err)
	}
}

func TestAccountAdjustmentReplayAfterLaterBalanceChange(t *testing.T) {
	_, r, user := newTransactionTestService(t)
	s := NewAccountService(r.Account)
	for _, id := range []string{"cash", "bank_card"} {
		if err := r.Account.Create(&model.Account{ID: id, UserID: user, Name: id, Type: id}); err != nil {
			t.Fatal(err)
		}
	}
	first := AccountAdjustmentRequest{0, -0.01, "核对", "one"}
	receipt, err := s.AdjustBalance("cash", user, first)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.AdjustBalance("bank_card", user, first); !errors.Is(err, ErrTransactionIdempotencyConflict) {
		t.Fatal(err)
	}
	if _, err := s.AdjustBalance("cash", user, AccountAdjustmentRequest{-0.01, 0, "复核", "two"}); err != nil {
		t.Fatal(err)
	}
	replay, err := s.AdjustBalance("cash", user, first)
	if err != nil || *replay != *receipt {
		t.Fatalf("replay: %v %v", replay, err)
	}
	got, err := s.GetByID("cash", user)
	if err != nil || got.CurrentBalance != 0 {
		t.Fatalf("reapplied delta: %v %v", got, err)
	}
	assertAccountCreationCounts(t, r, user, 2, 0, 0)
}
