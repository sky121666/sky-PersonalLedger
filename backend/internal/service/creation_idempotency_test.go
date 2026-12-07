package service

import (
	"encoding/json"
	"errors"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/repository"
	"gorm.io/gorm"
	"sync"
	"testing"
)

func templateRetryRequest(t *testing.T, key string) ApplyTemplateRequest {
	t.Helper()
	var req ApplyTemplateRequest
	if err := json.Unmarshal([]byte(`{"idempotency_key":"`+key+`","transaction_date":"2026-11-01","amount":25}`), &req); err != nil {
		t.Fatal(err)
	}
	return req
}
func lendingRetryRequest(t *testing.T, account, key string) CreateLendingRequest {
	t.Helper()
	var req CreateLendingRequest
	b, _ := json.Marshal(map[string]any{"idempotency_key": key, "type": "lend_out", "contact_name": "Synthetic retry", "principal": 25, "lend_date": "2026-11-01", "account_id": account, "create_transaction": true})
	if err := json.Unmarshal(b, &req); err != nil {
		t.Fatal(err)
	}
	return req
}
func assertCreationBalance(t *testing.T, r *repository.Repositories, u uint, a string) {
	t.Helper()
	account, err := r.Account.GetByID(a)
	if err != nil {
		t.Fatal(err)
	}
	if account.CurrentBalance != 75 {
		t.Fatalf("balance=%v want 75", account.CurrentBalance)
	}
	for _, m := range []any{&model.Transaction{}, &model.AccountLog{}} {
		var n int64
		if err := r.Account.DB().Model(m).Where("user_id = ?", u).Count(&n).Error; err != nil {
			t.Fatal(err)
		}
		if n != 1 {
			t.Fatalf("%T count=%d want 1", m, n)
		}
	}
}
func TestTemplateApplyRetryCreatesOneFinancialFact(t *testing.T) {
	s, r, u := newTemplateTestService(t)
	tpl, a := createTemplateFixture(t, s, r, u, 100)
	req := templateRetryRequest(t, "template-retry")
	first, err := s.Apply(tpl.ID, u, req)
	if err != nil {
		t.Fatal(err)
	}
	second, err := s.Apply(tpl.ID, u, req)
	if err != nil {
		t.Fatal(err)
	}
	if first.ID != second.ID {
		t.Fatal("retry created a second transaction")
	}
	assertCreationBalance(t, r, u, a)
	stored, _ := r.Template.GetByIDForUser(tpl.ID, u)
	if stored.UsedCount != 1 {
		t.Fatalf("usage=%d want 1", stored.UsedCount)
	}
	req.TransactionDate = "2026-11-02"
	if _, err = s.Apply(tpl.ID, u, req); err == nil {
		t.Fatal("changed intent with same key accepted")
	}
	assertCreationBalance(t, r, u, a)
	if err = s.Delete(tpl.ID, u); err != nil {
		t.Fatal(err)
	}
	again, err := s.Apply(tpl.ID, u, templateRetryRequest(t, "template-retry"))
	if err != nil || again.ID != first.ID {
		t.Fatalf("retry depends on deleted template: %v", err)
	}
	if err = s.txService.Delete(first.ID, u); err != nil {
		t.Fatal(err)
	}
	if _, err = s.Apply(tpl.ID, u, templateRetryRequest(t, "template-retry")); err == nil {
		t.Fatal("deleted result recreated")
	}
}
func TestLendingCreateRetryCreatesOneFinancialFact(t *testing.T) {
	_, r, u := newTransactionTestService(t)
	s := newLendingTestService(r)
	a := createAccountForTest(t, r, u, 100)
	req := lendingRetryRequest(t, a, "lending-create")
	first, err := s.Create(u, req)
	if err != nil {
		t.Fatal(err)
	}
	second, err := s.Create(u, req)
	if err != nil {
		t.Fatal(err)
	}
	if first.ID != second.ID {
		t.Fatal("retry created a second lending")
	}
	assertCreationBalance(t, r, u, a)
	req.Principal = 30
	if _, err = s.Create(u, req); err == nil {
		t.Fatal("changed amount accepted")
	}
	assertCreationBalance(t, r, u, a)
}
func TestCreationConcurrentRetries(t *testing.T) {
	for _, kind := range []string{"template", "lending"} {
		t.Run(kind, func(t *testing.T) {
			s, r, u := newTemplateTestService(t)
			tpl, a := createTemplateFixture(t, s, r, u, 100)
			l := newLendingTestService(r)
			var wg sync.WaitGroup
			ids := make(chan string, 4)
			for range 4 {
				wg.Add(1)
				go func() {
					defer wg.Done()
					if kind == "template" {
						v, e := s.Apply(tpl.ID, u, templateRetryRequest(t, "race"))
						if e != nil {
							t.Error(e)
							return
						}
						ids <- v.ID
					} else {
						v, e := l.Create(u, lendingRetryRequest(t, a, "race"))
						if e != nil {
							t.Error(e)
							return
						}
						ids <- v.ID
					}
				}()
			}
			wg.Wait()
			close(ids)
			expected := ""
			for id := range ids {
				if expected != "" && id != expected {
					t.Error("concurrent attempt duplicated record")
				}
				expected = id
			}
			assertCreationBalance(t, r, u, a)
		})
	}
}
func TestCreationRetrySurvivesBackupRestore(t *testing.T) {
	for _, kind := range []string{"template", "lending"} {
		t.Run(kind, func(t *testing.T) {
			s, r, u := newTemplateTestService(t)
			tpl, a := createTemplateFixture(t, s, r, u, 100)
			id := ""
			if kind == "template" {
				v, e := s.Apply(tpl.ID, u, templateRetryRequest(t, "restore"))
				if e != nil {
					t.Fatal(e)
				}
				id = v.ID
			} else {
				v, e := newLendingTestService(r).Create(u, lendingRetryRequest(t, a, "restore"))
				if e != nil {
					t.Fatal(e)
				}
				id = v.ID
			}
			backup, err := manualBackupService(r).CreateBackup(u)
			if err != nil {
				t.Fatal(err)
			}
			_, target, _ := newTransactionTestService(t)
			other := &model.User{Username: "restore-owner", PasswordHash: "synthetic"}
			if err = target.User.Create(other); err != nil {
				t.Fatal(err)
			}
			if err = manualBackupService(target).RestoreBackup(other.ID, writeBackupFile(t, backup)); err != nil {
				t.Fatal(err)
			}
			if kind == "template" {
				txs := NewTransactionService(target.Transaction, target.Account, target.Reminder, target.Lending, target.FamilyMember, NewAccountLogService(target.AccountLog, target.Account))
				v, e := NewTemplateService(target.Template, txs).Apply(tpl.ID, other.ID, templateRetryRequest(t, "restore"))
				if e != nil || v.ID != id {
					t.Fatalf("restore retry=%v %v", v, e)
				}
			} else {
				v, e := newLendingTestService(target).Create(other.ID, lendingRetryRequest(t, a, "restore"))
				if e != nil || v.ID != id {
					t.Fatalf("restore retry=%v %v", v, e)
				}
			}
			assertCreationBalance(t, target, other.ID, a)
		})
	}
}

func TestCreationBackupRejectsAmbiguousIntent(t *testing.T) {
	s, r, u := newTemplateTestService(t)
	tpl, _ := createTemplateFixture(t, s, r, u, 100)
	for _, key := range []string{"one", "two"} {
		if _, err := s.Apply(tpl.ID, u, templateRetryRequest(t, key)); err != nil {
			t.Fatal(err)
		}
	}
	b, err := manualBackupService(r).CreateBackup(u)
	if err != nil {
		t.Fatal(err)
	}
	b.RepaymentRequests[1].KeyHash = b.RepaymentRequests[0].KeyHash
	_, target, v := newTransactionTestService(t)
	if err := manualBackupService(target).RestoreBackup(v, writeBackupFile(t, b)); err == nil {
		t.Fatal("accepted two targets under one creation intent")
	}
}

func TestLendingCreationRetryAfterCommittedReadFailure(t *testing.T) {
	_, r, u := newTransactionTestService(t)
	s := newLendingTestService(r)
	a := createAccountForTest(t, r, u, 100)
	req := lendingRetryRequest(t, a, "read-failure")
	db := r.Account.DB()
	name := "creation_after_commit_read"
	if err := db.Callback().Query().Before("gorm:query").Register(name, func(tx *gorm.DB) {
		if tx.Statement.Table == "lendings" {
			tx.AddError(errors.New("synthetic committed response failure"))
		}
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Callback().Query().Remove(name) })
	if _, err := s.Create(u, req); err == nil {
		t.Fatal("read failure not injected")
	}
	if err := db.Callback().Query().Remove(name); err != nil {
		t.Fatal(err)
	}
	assertCreationBalance(t, r, u, a)
	if _, err := s.Create(u, req); err != nil {
		t.Fatal(err)
	}
	assertCreationBalance(t, r, u, a)
}
func TestCreationRejectedWriteReleasesClaim(t *testing.T) {
	s, r, u := newTemplateTestService(t)
	tpl, a := createTemplateFixture(t, s, r, u, 100)
	req := templateRetryRequest(t, "invalid-first")
	req.TransactionDate = "bad-date"
	if _, err := s.Apply(tpl.ID, u, req); err == nil {
		t.Fatal("invalid date accepted")
	}
	var count int64
	r.Account.DB().Model(&model.RepaymentRequest{}).Count(&count)
	if count != 0 {
		t.Fatal("failed transaction left request claim")
	}
	if _, err := s.Apply(tpl.ID, u, templateRetryRequest(t, "invalid-first")); err != nil {
		t.Fatal(err)
	}
	assertCreationBalance(t, r, u, a)
}
func TestCreationSeparateUsersAndSeparateIntents(t *testing.T) {
	s, r, u := newTemplateTestService(t)
	tpl, a := createTemplateFixture(t, s, r, u, 100)
	other := &model.User{Username: "other-create", PasswordHash: "synthetic"}
	if err := r.User.Create(other); err != nil {
		t.Fatal(err)
	}
	tpl2, a2 := createTemplateFixture(t, s, r, other.ID, 100)
	one, e := s.Apply(tpl.ID, u, templateRetryRequest(t, "shared-key"))
	if e != nil {
		t.Fatal(e)
	}
	two, e := s.Apply(tpl2.ID, other.ID, templateRetryRequest(t, "shared-key"))
	if e != nil || two.ID == one.ID {
		t.Fatalf("cross user creation collided: %v", e)
	}
	assertCreationBalance(t, r, u, a)
	assertCreationBalance(t, r, other.ID, a2)
	next, e := s.Apply(tpl.ID, u, templateRetryRequest(t, "different-key"))
	if e != nil || next.ID == one.ID {
		t.Fatalf("legitimate equal purchase collapsed: %v", e)
	}
}
func TestLendingDeletedResultIsNotRecreated(t *testing.T) {
	_, r, u := newTransactionTestService(t)
	s := newLendingTestService(r)
	a := createAccountForTest(t, r, u, 100)
	req := lendingRetryRequest(t, a, "deleted-result")
	first, err := s.Create(u, req)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.RecordRepayment(first.ID, u, RecordRepaymentRequest{
		Amount: 25, RecordDate: "2026-11-02", AccountID: &a, CreateTransaction: true,
	}); err != nil {
		t.Fatal(err)
	}
	if err := s.Delete(first.ID, u); err != nil {
		t.Fatal(err)
	}
	before, _ := r.Account.GetByID(a)
	if _, err := s.Create(u, req); !errors.Is(err, ErrCreationRequestUnavailable) {
		t.Fatalf("retry=%v want unavailable", err)
	}
	after, _ := r.Account.GetByID(a)
	if after.CurrentBalance != before.CurrentBalance {
		t.Fatal("deleted result retry changed balance")
	}
}

func TestRestoredCreationKeepsRetiredCategoryAndAllowsExplicitCorrection(t *testing.T) {
	s, r, u := newTemplateTestService(t)
	tpl, a := createTemplateFixture(t, s, r, u, 100)
	row, err := s.Apply(tpl.ID, u, templateRetryRequest(t, "historic"))
	if err != nil {
		t.Fatal(err)
	}
	if err := NewCategoryService(r.Category).Delete(*tpl.CategoryID, u); err != nil {
		t.Fatal(err)
	}
	backup, err := manualBackupService(r).CreateBackup(u)
	if err != nil {
		t.Fatal(err)
	}
	txs, target, v := newTransactionTestService(t)
	if err := manualBackupService(target).RestoreBackup(v, writeBackupFile(t, backup)); err != nil {
		t.Fatal(err)
	}
	detail, err := txs.GetByID(row.ID, v)
	if err != nil {
		t.Fatal(err)
	}
	if detail.Category == nil || detail.Category.Name != "Category" {
		t.Fatal("restored historical name was lost")
	}
	// Merely restoring preserves balances; only the explicit correction changes it.
	assertCreationBalance(t, target, v, a)
	req := CreateTransactionRequest{Type: "expense", Amount: 30, AccountID: a, CategoryID: tpl.CategoryID, TransactionDate: "2026-11-01", Remark: "Explicit correction", ExpectedRevision: TransactionEditVersion(detail)}
	updated, err := txs.UpdateWithRevision(row.ID, v, req)
	if err != nil {
		t.Fatal(err)
	}
	if updated.CategoryID == nil || *updated.CategoryID != *tpl.CategoryID {
		t.Fatal("historical category reassigned")
	}
	current, _ := target.Account.GetByID(a)
	if current.CurrentBalance != 70 {
		t.Fatalf("explicit correction balance=%v", current.CurrentBalance)
	}
	replay, err := NewTemplateService(target.Template, txs).Apply(tpl.ID, v, templateRetryRequest(t, "historic"))
	if err != nil || replay.ID != row.ID || replay.Amount != 30 {
		t.Fatalf("retry failed or undid correction: %v %v", replay, err)
	}
	current, _ = target.Account.GetByID(a)
	if current.CurrentBalance != 70 {
		t.Fatal("old retry overwrote explicit correction")
	}
}

func TestCreationBackupRequiresReplayEvidenceBeforeRestore(t *testing.T) {
	for _, kind := range []string{"template", "lending"} {
		for _, state := range []string{"missing", "null", "empty"} {
			t.Run(kind+"_"+state, func(t *testing.T) {
				s, r, u := newTemplateTestService(t)
				tpl, a := createTemplateFixture(t, s, r, u, 100)
				if kind == "template" {
					if _, err := s.Apply(tpl.ID, u, templateRetryRequest(t, "pending")); err != nil {
						t.Fatal(err)
					}
				} else {
					if _, err := newLendingTestService(r).Create(u, lendingRetryRequest(t, a, "pending")); err != nil {
						t.Fatal(err)
					}
				}
				b, err := manualBackupService(r).CreateBackup(u)
				if err != nil {
					t.Fatal(err)
				}
				raw, err := json.Marshal(b)
				if err != nil {
					t.Fatal(err)
				}
				var partial map[string]json.RawMessage
				if err = json.Unmarshal(raw, &partial); err != nil {
					t.Fatal(err)
				}
				switch state {
				case "missing":
					delete(partial, "repayment_requests")
				case "null":
					partial["repayment_requests"] = json.RawMessage("null")
				case "empty":
					partial["repayment_requests"] = json.RawMessage("[]")
				}
				raw, err = json.Marshal(partial)
				if err != nil {
					t.Fatal(err)
				}
				_, target, v := newTransactionTestService(t)
				sentinel := createAccountForTest(t, target, v, 123)
				err = manualBackupService(target).RestoreBackup(v, writeRawBackupFile(t, raw))
				if !errors.Is(err, ErrInvalidBackupFormat) {
					t.Fatalf("incomplete backup was not rejected: %v", err)
				}
				preserved, err := target.Account.GetByID(sentinel)
				if err != nil || preserved.CurrentBalance != 123 {
					t.Fatal("invalid restore changed existing target")
				}
			})
		}
	}
}
