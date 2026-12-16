package service

import (
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/model"
)

func TestRecurringCalendar(t *testing.T) {
	for _, tt := range []struct{ frequency, start, current, want string }{
		{"monthly", "2024-01-31", "2024-01-31", "2024-02-29"},
		{"monthly", "2024-01-31", "2024-02-29", "2024-03-31"},
		{"monthly", "2023-12-31", "2025-01-31", "2025-02-28"},
		{"yearly", "2024-02-29", "2024-02-29", "2025-02-28"},
		{"yearly", "2024-02-29", "2027-02-28", "2028-02-29"},
		{"weekly", "2024-12-31", "2024-12-31", "2025-01-07"},
		{"daily", "2024-02-28", "2024-02-28", "2024-02-29"},
	} {
		a, _ := parseLocalDate(tt.start)
		b, _ := parseLocalDate(tt.current)
		next, err := advanceRecurring(a, b, tt.frequency)
		if err != nil || next.Format(time.DateOnly) != tt.want {
			t.Fatalf("%+v got %v %v", tt, next, err)
		}
	}
}

func recurringInput(account string) CreateRecurringRequest {
	return CreateRecurringRequest{RequestID: uuid.NewString(), RecurringFields: RecurringFields{Name: "房租", Type: "expense", AccountID: account, Amount: 12.34, Frequency: "monthly", StartDate: "2020-01-31"}}
}

func TestRecurringIsolationAndIdempotency(t *testing.T) {
	s, repos, user := newTransactionTestService(t)
	req := recurringInput(createAccountForTest(t, repos, user, 100))
	if _, err := s.CreateRecurring(user+1, req); !errors.Is(err, ErrAccountNotFound) {
		t.Fatal(err)
	}
	rule, err := s.CreateRecurring(user, req)
	if err != nil {
		t.Fatal(err)
	}
	if got, err := s.ListRecurring(user + 1); err != nil || len(got.List) != 0 {
		t.Fatalf("%v %v", got, err)
	}
	act := ActRecurringRequest{Action: "confirm", ExpectedRevision: rule.Revision}
	if _, err := s.ActRecurring(user+1, rule.ID, act); !errors.Is(err, ErrRecurringMissing) {
		t.Fatal(err)
	}
	results := make(chan error, 2)
	for range 2 {
		go func() { _, err := s.ActRecurring(user, rule.ID, act); results <- err }()
	}
	a, b := <-results, <-results
	if !(a == nil && errors.Is(b, ErrRecurringConflict) || b == nil && errors.Is(a, ErrRecurringConflict)) {
		t.Fatalf("%v %v", a, b)
	}
	retry, err := s.CreateRecurring(user, req)
	if err != nil || retry.ID != rule.ID || retry.NextDate != "2020-02-29" || !retry.Due {
		t.Fatalf("%+v %v", retry, err)
	}
	req.Amount++
	if _, err := s.CreateRecurring(user, req); !errors.Is(err, ErrRecurringConflict) {
		t.Fatal(err)
	}
	next, err := s.ActRecurring(user, rule.ID, ActRecurringRequest{"skip", retry.Revision})
	if err != nil || next.NextDate != "2020-03-31" {
		t.Fatalf("%v %v", next, err)
	}
	var txs []model.Transaction
	if err := s.txRepo.DB().Find(&txs).Error; err != nil || len(txs) != 1 || txs[0].TransactionDate.Format(time.DateOnly) != "2020-01-31" || txs[0].Amount != 12.34 {
		t.Fatalf("%+v %v", txs, err)
	}
}

func TestRecurringRollback(t *testing.T) {
	s, repos, user := newTransactionTestService(t)
	rule, err := s.CreateRecurring(user, recurringInput(createAccountForTest(t, repos, user, 100)))
	if err != nil {
		t.Fatal(err)
	}
	db := s.txRepo.DB()
	if err := db.Exec("CREATE TRIGGER fail_advance BEFORE UPDATE ON recurring_transactions BEGIN SELECT RAISE(ABORT,'advance failed'); END").Error; err != nil {
		t.Fatal(err)
	}
	act := ActRecurringRequest{"confirm", rule.Revision}
	if _, err := s.ActRecurring(user, rule.ID, act); err == nil {
		t.Fatal("expected failure")
	}
	for _, row := range []any{&model.Transaction{}, &model.RepaymentRequest{}, &model.AccountLog{}} {
		var n int64
		if err := db.Model(row).Count(&n).Error; err != nil || n != 0 {
			t.Fatalf("%T: %d %v", row, n, err)
		}
	}
	if a, err := repos.Account.GetByID(rule.AccountID); err != nil || a.CurrentBalance != 100 {
		t.Fatalf("%v %v", a, err)
	}
	if err := db.Exec("DROP TRIGGER fail_advance").Error; err != nil {
		t.Fatal(err)
	}
	if _, err := s.ActRecurring(user, rule.ID, act); err != nil {
		t.Fatal(err)
	}
}

func TestRecurringBackupRestore(t *testing.T) {
	s, r, u := newTransactionTestService(t)
	b := NewBackupService(s.txRepo.DB(), r.Account, r.Category, r.Transaction, r.Budget, r.Reminder, r.Lending, r.Template, r.Notification, r.Tag, r.User, r.FamilyMember, r.AIReport)
	req := recurringInput(createAccountForTest(t, r, u, 100))
	legacy, err := b.CreateBackup(u)
	if err != nil {
		t.Fatal(err)
	}
	rule, err := s.CreateRecurring(u, req)
	if err != nil {
		t.Fatal(err)
	}
	rule, err = s.ActRecurring(u, rule.ID, ActRecurringRequest{"confirm", rule.Revision})
	if err != nil {
		t.Fatal(err)
	}
	paused, err := s.ActRecurring(u, rule.ID, ActRecurringRequest{"pause", rule.Revision})
	if err != nil {
		t.Fatal(err)
	}
	backup, err := b.CreateBackup(u)
	if err != nil || len(backup.RecurringTransactions) != 1 {
		t.Fatalf("%v %v", backup, err)
	}
	file := writeBackupFile(t, backup)
	backup.RecurringTransactions[0].UserID++
	if err := b.RestoreBackup(u, writeBackupFile(t, backup)); err == nil {
		t.Fatal("mixed owners accepted")
	}
	backup.RecurringTransactions[0].UserID = u
	backup.RecurringTransactions[0].AccountID = uuid.NewString()
	if err := b.RestoreBackup(u, writeBackupFile(t, backup)); err == nil {
		t.Fatal("dangling account accepted")
	}
	if err := b.RestoreBackup(u, file); err != nil {
		t.Fatal(err)
	}
	list, err := s.ListRecurring(u)
	if err != nil || len(list.List) != 1 || list.List[0].IsActive || list.List[0].Due || list.List[0].NextDate != "2020-02-29" {
		t.Fatalf("%v %v", list, err)
	}
	resumed, err := s.ActRecurring(u, rule.ID, ActRecurringRequest{"resume", paused.Revision})
	if err != nil || !resumed.Due || resumed.Revision == rule.Revision {
		t.Fatalf("%v %v", resumed, err)
	}
	if err := b.RestoreBackup(u, writeBackupFile(t, legacy)); err != nil {
		t.Fatal(err)
	}
	if list, err := s.ListRecurring(u); err != nil || len(list.List) != 0 {
		t.Fatalf("%v %v", list, err)
	}
}

func TestRecurringRechecksReferencesAndEligibility(t *testing.T) {
	s, repos, u := newTransactionTestService(t)
	req := recurringInput(createAccountForTest(t, repos, u, 100))
	db := s.txRepo.DB()
	cat := model.Category{ID: uuid.NewString(), Name: "餐饮", Type: "expense", IsSystem: true, UserID: u}
	if err := db.Create(&cat).Error; err != nil {
		t.Fatal(err)
	}
	req.CategoryID = &cat.ID
	rule, err := s.CreateRecurring(u, req)
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&cat).Update("name", "还款").Error; err != nil {
		t.Fatal(err)
	}
	if _, err := s.ActRecurring(u, rule.ID, ActRecurringRequest{"confirm", rule.Revision}); !errors.Is(err, ErrRecurringInvalid) {
		t.Fatal(err)
	}
	req.RequestID = uuid.NewString()
	if _, err := s.CreateRecurring(u, req); !errors.Is(err, ErrRecurringInvalid) {
		t.Fatal(err)
	}
	req.CategoryID = nil
	req.Name = "手机充值"
	if _, err := s.CreateRecurring(u, req); !errors.Is(err, ErrRecurringInvalid) {
		t.Fatal(err)
	}
	req.Name = "午餐"
	req.StartDate = time.Now().AddDate(0, 0, 2).Format(time.DateOnly)
	future, err := s.CreateRecurring(u, req)
	if err != nil || future.Due {
		t.Fatalf("%v %v", future, err)
	}
	for _, action := range []string{"confirm", "skip"} {
		if _, err := s.ActRecurring(u, future.ID, ActRecurringRequest{action, future.Revision}); !errors.Is(err, ErrRecurringConflict) {
			t.Fatal(err)
		}
	}
	if a, err := repos.Account.GetByID(req.AccountID); err != nil || a.CurrentBalance != 100 {
		t.Fatalf("%v %v", a, err)
	}
}
