package service

import (
	"errors"
	"strings"
	"testing"

	"github.com/sky/personal-ledger/internal/model"
	"gorm.io/gorm"
)

func TestTransactionImportReconciliationLifecycle(t *testing.T) {
	f := newTransactionImportFixture(t)
	uid := f.user.ID
	original, err := f.service.transactions.Create(uid, CreateTransactionRequest{Type: "expense", AccountID: f.account.ID, CategoryID: &f.expenseCategory.ID, Amount: 12.30, Remark: "手记", TransactionDate: "2026-06-15"})
	if err != nil {
		t.Fatal(err)
	}
	otherOrder := strings.Replace(wxExpense, "00001", "00003", 1)
	preview := func(data string) *TransactionImportPreview {
		p, err := f.service.Preview(uid, "bill.csv", strings.NewReader(wxHeader+data), f.account.ID)
		if err != nil {
			t.Fatal(err)
		}
		return p
	}
	p := preview(wxIncome + wxExpense + otherOrder + wxExpense)
	if _, err := f.service.Commit(uid, p.ID); !errors.Is(err, ErrTransactionImportDecision) {
		t.Fatal(err)
	}
	if _, err := f.service.Reconciliation(f.other.ID, p.ID, 0, 40); !errors.Is(err, ErrTransactionImportNotFound) {
		t.Fatal(err)
	}
	page, err := f.service.Reconciliation(uid, p.ID, 0, 1)
	if err != nil || page.Total != 4 || page.ReviewRows != 2 || page.DuplicateRows != 1 || page.NewRows != 1 || len(page.Rows) != 1 || page.Rows[0].Row != 3 || page.Rows[0].State != "review" || len(page.Rows[0].Matches) != 1 || !page.Rows[0].Matches[0].Linkable {
		t.Fatalf("%+v %v", page, err)
	}
	rest, err := f.service.Reconciliation(uid, p.ID, 1, 40)
	if err != nil || rest.Revision != page.Revision || len(rest.Rows) != 3 || rest.Rows[0].Row != 4 || rest.Rows[1].Row != 2 || rest.Rows[2].State != "duplicate" {
		t.Fatalf("%+v %v", rest, err)
	}
	link := TransactionImportDecision{Row: 3, Action: "link", TransactionID: original.ID}
	skip := TransactionImportDecision{Row: 4, Action: "skip"}
	for _, decisions := range [][]TransactionImportDecision{{link}, {link, link, skip}, {link, {Row: 4, Action: "link", TransactionID: original.ID}}, {link, skip, {Row: 5, Action: "skip"}}, {link, skip, {Row: 999, Action: "create"}}, {link, {Row: 4, Action: "skip", TransactionID: original.ID}}, {{Row: 3, Action: "link", TransactionID: "unknown"}, skip}} {
		if _, err := f.service.CommitReconciliation(uid, p.ID, TransactionImportReconciliationRequest{Revision: page.Revision, Decisions: decisions}); !errors.Is(err, ErrTransactionImportDecision) {
			t.Fatalf("%+v %v", decisions, err)
		}
	}
	req := TransactionImportReconciliationRequest{Revision: page.Revision, Decisions: []TransactionImportDecision{link, skip}}
	if _, err := f.service.CommitReconciliation(f.other.ID, p.ID, req); !errors.Is(err, ErrTransactionImportNotFound) {
		t.Fatal(err)
	}
	assertTransactionImportHasNoMutation(t, f, 87.70, 0)
	stale := preview(wxExpense)
	before, err := f.service.Reconciliation(uid, stale.ID, 0, 40)
	if err != nil {
		t.Fatal(err)
	}
	result, err := f.service.CommitReconciliation(uid, p.ID, req)
	if err != nil || result.LinkedRows != 1 || result.SkippedRows != 1 || result.CreatedRows != 1 || result.DuplicateRows != 1 {
		t.Fatalf("%+v %v", result, err)
	}
	assertTransactionImportHasNoMutation(t, f, 93.30, 1)
	if _, err := f.service.CommitReconciliation(uid, stale.ID, TransactionImportReconciliationRequest{Revision: before.Revision, Decisions: []TransactionImportDecision{}}); !errors.Is(err, ErrTransactionImportState) {
		t.Fatal(err)
	}
	restarted := NewTransactionImportService(f.service.transactions)
	stored, err := restarted.Get(uid, p.ID)
	if err != nil || stored.LinkedRows != 1 || stored.SkippedRows != 1 {
		t.Fatalf("%+v %v", stored, err)
	}
	rollback, err := restarted.Rollback(uid, p.ID)
	if err != nil || rollback.RolledBackRows != 1 {
		t.Fatalf("%+v %v", rollback, err)
	}
	assertTransactionImportHasNoMutation(t, f, 87.70, 0)
	saved, err := f.repos.Transaction.GetByIDForUser(original.ID, uid)
	if err != nil || saved.ImportFingerprint == nil || saved.Source != "manual" || saved.Amount != original.Amount || saved.Remark != original.Remark || saved.CategoryID == nil || *saved.CategoryID != f.expenseCategory.ID || TransactionEditVersion(saved) == TransactionEditVersion(original) || !saved.UpdatedAt.After(original.UpdatedAt) {
		t.Fatalf("%+v %v", saved, err)
	}
	if next := preview(wxExpense + otherOrder); next.DuplicateRows != 1 || !next.Rows[0].Duplicate {
		t.Fatalf("%+v", next)
	}
}

func TestTransactionImportReconciliationConcurrency(t *testing.T) {
	f := newTransactionImportFixture(t)
	uid := f.user.ID
	tx, err := f.service.transactions.Create(uid, CreateTransactionRequest{Type: "expense", AccountID: f.account.ID, Amount: 12.30, TransactionDate: "2026-06-15"})
	if err != nil {
		t.Fatal(err)
	}
	p, err := f.service.Preview(uid, "wx.csv", strings.NewReader(wxHeader+wxExpense), f.account.ID)
	if err != nil {
		t.Fatal(err)
	}
	review, err := f.service.Reconciliation(uid, p.ID, 0, 40)
	if err != nil {
		t.Fatal(err)
	}
	req := TransactionImportReconciliationRequest{Revision: review.Revision, Decisions: []TransactionImportDecision{{Row: 2, Action: "link", TransactionID: tx.ID}}}
	if err := f.repos.Transaction.DB().Model(&model.Transaction{}).Where("id = ?", tx.ID).Update("remark", "更新").Error; err != nil {
		t.Fatal(err)
	}
	if _, err := f.service.CommitReconciliation(uid, p.ID, req); !errors.Is(err, ErrTransactionImportState) {
		t.Fatal(err)
	}
	review, err = f.service.Reconciliation(uid, p.ID, 0, 40)
	if err != nil {
		t.Fatal(err)
	}
	req.Revision = review.Revision
	results := make(chan error, 2)
	for range 2 {
		go func() {
			_, err := NewTransactionImportService(f.service.transactions).CommitReconciliation(uid, p.ID, req)
			results <- err
		}()
	}
	success := 0
	for range 2 {
		err := <-results
		if err == nil {
			success++
		} else if !errors.Is(err, ErrTransactionImportState) {
			t.Fatal(err)
		}
	}
	if success != 1 {
		t.Fatal(success)
	}
	assertTransactionImportHasNoMutation(t, f, 87.70, 0)
}

func TestTransactionImportReconciliationOtherBatch(t *testing.T) {
	f := newTransactionImportFixture(t)
	uid := f.user.ID
	original, err := f.service.Preview(uid, "csv.csv", strings.NewReader("日期,类型,分类,金额,账户,备注\n2026-06-15,支出,餐饮,12.30,现金,午餐\n"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = f.service.Commit(uid, original.ID); err != nil {
		t.Fatal(err)
	}
	p, err := f.service.Preview(uid, "wx.csv", strings.NewReader(wxHeader+wxExpense), f.account.ID)
	if err != nil {
		t.Fatal(err)
	}
	review, err := f.service.Reconciliation(uid, p.ID, 0, 40)
	if err != nil || review.ReviewRows != 1 || len(review.Rows[0].Matches) != 1 || review.Rows[0].Matches[0].Linkable {
		t.Fatalf("%+v %v", review, err)
	}
	req := TransactionImportReconciliationRequest{Revision: review.Revision, Decisions: []TransactionImportDecision{{Row: 2, Action: "link", TransactionID: review.Rows[0].Matches[0].ID}}}
	if _, err = f.service.CommitReconciliation(uid, p.ID, req); !errors.Is(err, ErrTransactionImportDecision) {
		t.Fatal(err)
	}
	if _, err = f.service.Rollback(uid, original.ID); err != nil {
		t.Fatal(err)
	}
	if _, err = f.service.CommitReconciliation(uid, p.ID, req); !errors.Is(err, ErrTransactionImportState) {
		t.Fatal(err)
	}
	assertTransactionImportHasNoMutation(t, f, 100, 0)
}

func TestTransactionImportReconciliationLinkRollbackOnLaterFailure(t *testing.T) {
	f := newTransactionImportFixture(t)
	uid := f.user.ID
	account := financeAtomicityHighAccount(t, f.repos, uid)
	tx, err := f.service.transactions.Create(uid, CreateTransactionRequest{Type: "expense", AccountID: account, Amount: 12.30, TransactionDate: "2026-06-15"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.service.transactions.Create(uid, CreateTransactionRequest{Type: "income", AccountID: account, Amount: 12.30, TransactionDate: "2026-06-14"}); err != nil {
		t.Fatal(err)
	}
	p, err := f.service.Preview(uid, "wx.csv", strings.NewReader(wxHeader+wxExpense+strings.Replace(wxIncome, "5.60", "100.00", 1)), account)
	if err != nil {
		t.Fatal(err)
	}
	review, err := f.service.Reconciliation(uid, p.ID, 0, 40)
	if err != nil {
		t.Fatal(err)
	}
	req := TransactionImportReconciliationRequest{Revision: review.Revision, Decisions: []TransactionImportDecision{{Row: 2, Action: "link", TransactionID: tx.ID}}}
	observed := financeAtomicityObserveOverflow(t, f.repos.Transaction.DB(), account, func(db *gorm.DB) {
		var staged model.Transaction
		if err := db.First(&staged, "id = ? AND user_id = ?", tx.ID, uid).Error; err != nil || staged.ImportFingerprint == nil || TransactionEditVersion(&staged) == TransactionEditVersion(tx) {
			t.Fatalf("missing staged link: %+v %v", staged, err)
		}
	})
	_, err = f.service.CommitReconciliation(uid, p.ID, req)
	financeAtomicityRequireRangeFailure(t, err, observed)
	saved, err := f.repos.Transaction.GetByIDForUser(tx.ID, uid)
	if err != nil || saved.ImportFingerprint != nil || TransactionEditVersion(saved) != TransactionEditVersion(tx) {
		t.Fatalf("partial link: %+v %v", saved, err)
	}
	retry, err := f.service.Reconciliation(uid, p.ID, 0, 40)
	if err != nil || retry.Revision != review.Revision {
		t.Fatalf("%+v %v", retry, err)
	}
}

func TestTransactionImportReconciliationAccountBoundaries(t *testing.T) {
	f := newTransactionImportFixture(t)
	uid := f.user.ID
	create := func(owner uint, account string) *model.Transaction {
		tx, err := f.service.transactions.Create(owner, CreateTransactionRequest{Type: "expense", AccountID: account, Amount: 12.30, TransactionDate: "2026-06-15"})
		if err != nil {
			t.Fatal(err)
		}
		return tx
	}
	other := create(f.other.ID, financeAtomicityHighAccount(t, f.repos, f.other.ID))
	different := create(uid, financeAtomicityHighAccount(t, f.repos, uid))
	p, err := f.service.Preview(uid, "wx.csv", strings.NewReader(wxHeader+wxExpense), f.account.ID)
	if err != nil {
		t.Fatal(err)
	}
	review, err := f.service.Reconciliation(uid, p.ID, 0, 40)
	if err != nil || review.ReviewRows != 1 || len(review.Rows[0].Matches) != 1 || review.Rows[0].Matches[0].ID != different.ID || review.Rows[0].Matches[0].Linkable {
		t.Fatalf("%+v %v", review, err)
	}
	for _, id := range []string{other.ID, different.ID} {
		req := TransactionImportReconciliationRequest{Revision: review.Revision, Decisions: []TransactionImportDecision{{Row: 2, Action: "link", TransactionID: id}}}
		if _, err = f.service.CommitReconciliation(uid, p.ID, req); !errors.Is(err, ErrTransactionImportDecision) {
			t.Fatal(err)
		}
	}
	assertTransactionImportHasNoMutation(t, f, 100, 0)
}
