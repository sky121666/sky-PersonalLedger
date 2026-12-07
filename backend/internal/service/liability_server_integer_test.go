package service

import (
	"os"
	"reflect"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/sky/personal-ledger/internal/config"
	"github.com/sky/personal-ledger/internal/database"
	"github.com/sky/personal-ledger/internal/model"
	"gorm.io/gorm"
)

// These are real driver tests, never evidence inferred from SQLite. Each DSN
// must identify a disposable test database (the matrix script provisions it).
func TestLiabilityServerIntegerBoundary(t *testing.T) {
	for _, driver := range []string{"postgres", "mysql"} {
		t.Run(driver, func(t *testing.T) {
			dsn := strings.TrimSpace(os.Getenv("LEDGER_TEST_" + strings.ToUpper(driver) + "_DSN"))
			if dsn == "" {
				t.Skip("isolated database DSN not supplied")
			}
			db, err := database.InitWithConfig(config.DatabaseConfig{Driver: driver, DSN: dsn, MaxOpenConns: 8, MaxIdleConns: 4})
			if err != nil {
				t.Fatal(err)
			}
			sqlDB, err := db.DB()
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = sqlDB.Close() })

			for _, stored := range []int64{9007199254740000, 7036874417766401} {
				t.Run("managed-paid-boundary-"+strconv.FormatInt(stored, 10), func(t *testing.T) {
					f := newDebtServerFixture(t, db)
					if err := db.Exec("UPDATE accounts SET total_paid_cents = ? WHERE id = ?", stored, f.debt).Error; err != nil {
						t.Fatal(err)
					}
					before := debtBoundarySnapshot(t, db)
					req := DebtPaymentRequest{AccountID: &f.debt, SourceKind: "account", SourceAccountID: &f.cash,
						Amount: 20, Allocations: []DebtPaymentPart{{PlanID: f.a, Principal: 20}}, IdempotencyKey: "boundary"}
					if _, err := f.svc.Pay(f.user, req); err == nil {
						t.Fatal("managed payment accepted unsafe cumulative amount")
					}
					if after := debtBoundarySnapshot(t, db); after != before {
						t.Fatal("managed rejection changed persistent effects")
					}
					if err := db.Exec("UPDATE accounts SET total_paid_cents = 0 WHERE id = ?", f.debt).Error; err != nil {
						t.Fatal(err)
					}
					if _, err := f.svc.Pay(f.user, req); err != nil {
						t.Fatalf("same intent could not retry: %v", err)
					}
					debtAssert(t, f, 980, 1980, 580, 300, 100, 0)
				})
			}

			t.Run("reminder-overflow-retry-undo", func(t *testing.T) {
				f, svc, r, debt := newReminderServerIntegerFixture(t, db)
				if err := db.Exec("UPDATE accounts SET total_paid_cents = ? WHERE id = ?", int64(9007199254740000), debt).Error; err != nil {
					t.Fatal(err)
				}
				req := RecordPaymentRequest{Amount: 20, AccountID: &f.cash, IdempotencyKey: "original"}
				before := reminderIntegerSnapshot(t, db, f.user)
				if _, err := svc.RecordPayment(r.ID, f.user, req); err == nil {
					t.Fatal("overflow was accepted")
				}
				if !reflect.DeepEqual(before, reminderIntegerSnapshot(t, db, f.user)) {
					t.Fatal("overflow partially committed")
				}
				if err := db.Exec("UPDATE accounts SET total_paid_cents = 0 WHERE id = ?", debt).Error; err != nil {
					t.Fatal(err)
				}
				if _, err := svc.RecordPayment(r.ID, f.user, req); err != nil {
					t.Fatal(err)
				}
				if err := f.tx.Delete(findReminderTransactionID(t, f.repos, f.user, r.ID), f.user); err != nil {
					t.Fatal(err)
				}
				assertReliabilityAccount(t, f.repos, debt, 500, 0)
				assertReliabilityAccount(t, f.repos, f.cash, 2000, 0)
			})

			for _, target := range []string{"reminder", "account"} {
				t.Run("undo-last-cent-"+target, func(t *testing.T) {
					f, svc, r, debt := newReminderServerIntegerFixture(t, db)
					if _, err := svc.RecordPayment(r.ID, f.user, RecordPaymentRequest{Amount: 0.01, AccountID: &f.cash, IdempotencyKey: "cent"}); err != nil {
						t.Fatal(err)
					}
					query, id := "UPDATE reminders SET current_balance_cents = ? WHERE id = ?", r.ID
					if target == "account" {
						query, id = "UPDATE accounts SET current_balance_cents = ? WHERE id = ?", debt
					}
					if err := db.Exec(query, int64(7036874417766400), id).Error; err != nil {
						t.Fatal(err)
					}
					before := reminderIntegerSnapshot(t, db, f.user)
					if err := f.tx.Delete(findReminderTransactionID(t, f.repos, f.user, r.ID), f.user); err == nil {
						t.Fatal("lossy reversal accepted")
					}
					if !reflect.DeepEqual(before, reminderIntegerSnapshot(t, db, f.user)) {
						t.Fatal("rejected reversal changed ledger")
					}
				})
			}

			t.Run("managed-pure-interest-unchanged-timestamp", func(t *testing.T) {
				fixed := time.Date(2026, 11, 6, 0, 0, 0, 0, time.UTC)
				f := newDebtServerFixture(t, db.Session(&gorm.Session{NowFunc: func() time.Time { return fixed }}))
				op, err := f.svc.Pay(f.user, DebtPaymentRequest{AccountID: &f.debt, SourceKind: "account", SourceAccountID: &f.cash,
					Amount: 0.03, Allocations: []DebtPaymentPart{{PlanID: f.a, CashInterest: 0.03}}, IdempotencyKey: "cash-interest"})
				if err != nil {
					t.Fatalf("unchanged debt amounts were mistaken for a conflict: %v", err)
				}
				debtAssert(t, f, 1000, 1999.97, 600, 300, 100, 0)
				if _, err := f.svc.Reverse(f.user, op.ID, DebtReverseRequest{IdempotencyKey: "undo-interest"}); err != nil {
					t.Fatal(err)
				}
				debtAssert(t, f, 1000, 2000, 600, 300, 100, 0)
			})

			t.Run("pure-interest-concurrent-replay", func(t *testing.T) {
				f, svc, r, debt := newReminderServerIntegerFixture(t, db)
				req := RecordPaymentRequest{Amount: 0.03, InterestAmount: 0.03, AccountID: &f.cash, IdempotencyKey: "interest"}
				start, results := make(chan struct{}), make(chan error, 4)
				var group sync.WaitGroup
				for range 4 {
					group.Add(1)
					go func() { defer group.Done(); <-start; _, err := svc.RecordPayment(r.ID, f.user, req); results <- err }()
				}
				close(start)
				group.Wait()
				close(results)
				for err := range results {
					if err != nil {
						t.Fatal(err)
					}
				}
				assertReliabilityAccount(t, f.repos, debt, 500, 0)
				assertReliabilityAccount(t, f.repos, f.cash, 1999.97, 0)
				var count int64
				if err := db.Model(&model.Transaction{}).Where("user_id = ? AND reminder_id = ?", f.user, r.ID).Count(&count).Error; err != nil || count != 1 {
					t.Fatalf("same key produced %d payments: %v", count, err)
				}
				if err := f.tx.Delete(findReminderTransactionID(t, f.repos, f.user, r.ID), f.user); err != nil {
					t.Fatal(err)
				}
				assertReliabilityAccount(t, f.repos, f.cash, 2000, 0)
			})
		})
	}
}

func newReminderServerIntegerFixture(t *testing.T, db *gorm.DB) (debtFixture, *ReminderService, *model.Reminder, string) {
	t.Helper()
	f := newDebtServerFixture(t, db)
	svc, _ := repaymentServices(f.repos)
	debt := createTypedAccountForTest(t, f.repos, f.user, "loan", 500)
	r, err := svc.Create(f.user, CreateReminderRequest{Name: "Synthetic integer reminder", AccountID: &debt, PaymentDay: 15})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		for _, table := range []any{&model.RepaymentRequest{}, &model.Reminder{}} {
			if err := db.Unscoped().Where("user_id = ?", f.user).Delete(table).Error; err != nil {
				t.Error(err)
			}
		}
	})
	return f, svc, r, debt
}
