package service

import (
	"errors"
	"testing"

	"github.com/sky/personal-ledger/internal/model"
)

func batchItem(row *model.Transaction) TransactionBatchUpdateItem {
	return TransactionBatchUpdateItem{ID: row.ID, ExpectedRevision: TransactionEditVersion(row)}
}

func TestTransactionBatchUpdateMoveAtomic(t *testing.T) {
	svc, repos, user := newTransactionTestService(t)
	db := repos.Transaction.DB()
	from := createAccountForTest(t, repos, user, 100)
	to := createTypedAccountForTest(t, repos, user, "credit", 50)
	req := TransactionBatchUpdateRequest{AccountID: &to}
	for _, kind := range []string{"expense", "income"} {
		row, err := svc.Create(user, CreateTransactionRequest{AccountID: from, Type: kind, Amount: 12.37, TransactionDate: "2026-04-15T00:10:32.123456+08:00"})
		if err != nil {
			t.Fatal(err)
		}
		req.Items = append(req.Items, batchItem(row))
	}
	// A nonzero net change makes a partial reversal observable.
	extra, err := svc.Create(user, CreateTransactionRequest{AccountID: from, Type: "expense", Amount: 0.19, TransactionDate: "2026-04-15"})
	if err != nil {
		t.Fatal(err)
	}
	req.Items = append(req.Items, batchItem(extra))
	check := func(old, new, logs int64) {
		t.Helper()
		for id, want := range map[string]int64{from: old, to: new} {
			a, err := repos.Account.GetByID(id)
			if err != nil || a.CurrentBalance.Cents() != want {
				t.Fatalf("balance %v want %d err %v", a, want, err)
			}
		}
		var count int64
		if err := db.Model(&model.AccountLog{}).Where("user_id = ?", user).Count(&count).Error; err != nil || count != logs {
			t.Fatalf("logs %d want %d err %v", count, logs, err)
		}
	}
	check(9981, 5000, 3)
	if err := db.Exec(`CREATE TRIGGER fail_second BEFORE UPDATE OF account_id ON transactions
 WHEN OLD.id = (SELECT id FROM transactions ORDER BY id LIMIT 1 OFFSET 1)
 BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END`).Error; err != nil {
		t.Fatal(err)
	}
	if n, err := svc.BatchUpdate(user, req); err == nil || n != 0 {
		t.Fatalf("failed batch %d %v", n, err)
	}
	check(9981, 5000, 3)
	if err := db.Exec("DROP TRIGGER fail_second").Error; err != nil {
		t.Fatal(err)
	}
	if n, err := svc.BatchUpdate(user, req); err != nil || n != 3 {
		t.Fatalf("move %d %v", n, err)
	}
	check(10000, 5019, 9)
	if n, err := svc.BatchUpdate(user, req); !errors.Is(err, ErrTransactionEditConflict) || n != 0 {
		t.Fatalf("retry %d %v", n, err)
	}
	for i, item := range req.Items {
		row, err := svc.GetByID(item.ID, user)
		if err != nil || row.AccountID != to || item.ExpectedRevision == TransactionEditVersion(row) {
			t.Fatalf("move %v %v", row, err)
		}
		req.Items[i] = batchItem(row)
	}
	if n, err := svc.BatchUpdate(user, req); err != nil || n != 0 {
		t.Fatalf("no-op %d %v", n, err)
	}
	check(10000, 5019, 9)
}

func TestTransactionBatchUpdateMetadata(t *testing.T) {
	svc, repos, user := newTransactionTestService(t)
	db := repos.Transaction.DB()
	account := createAccountForTest(t, repos, user, 100)
	tag := model.Tag{ID: "t", UserID: user, Name: "旅行"}
	category := model.Category{ID: "cat", Type: "expense", UserID: user, Name: "交通"}
	for _, obj := range []any{&tag, &category} {
		if err := db.Create(obj).Error; err != nil {
			t.Fatal(err)
		}
	}
	req := TransactionBatchUpdateRequest{Tags: []string{tag.Name}}
	for _, src := range []string{"manual", "template", "import"} {
		row, err := svc.Create(user, CreateTransactionRequest{AccountID: account, Type: "expense", Amount: 1.01, TransactionDate: "2026-04-15T00:10:32.123456+08:00", Remark: "keep"})
		if err != nil {
			t.Fatal(err)
		}
		if err := db.Model(&model.Transaction{}).Where("id = ?", row.ID).Updates(map[string]any{"source": src, "images": `["legacy.png"]`, "spending_amount_cents": 39, "spending_policy_version": 1}).Error; err != nil {
			t.Fatal(err)
		}
		row, err = svc.GetByID(row.ID, user)
		if err != nil {
			t.Fatal(err)
		}
		req.Items = append(req.Items, batchItem(row))
	}
	for step := 0; step < 3; step++ {
		if step == 1 {
			req.Tags = nil
			req.CategoryID = &category.ID
		}
		if step == 2 {
			req.Tags = []string{}
			req.CategoryID = nil
		}
		if n, err := svc.BatchUpdate(user, req); err != nil || n != 3 {
			t.Fatalf("step %d: %d %v", step, n, err)
		}
		for i, item := range req.Items {
			row, err := svc.GetByID(item.ID, user)
			if err != nil {
				t.Fatal(err)
			}
			if step > 0 && (row.CategoryID == nil || *row.CategoryID != category.ID) {
				t.Fatal("category missing")
			}
			if step == 2 && row.Tags != "[]" {
				t.Fatal(row.Tags)
			}
			req.Items[i] = batchItem(row)
			if row.Source != []string{"manual", "template", "import"}[i] || row.Images != `["legacy.png"]` || row.SpendingAmount == nil || row.SpendingAmount.Cents() != 39 || row.Amount.Cents() != 101 || row.Remark != "keep" || row.TransactionDate.Nanosecond() != 123456000 {
				t.Fatalf("metadata lost %+v", row)
			}
		}
		var got model.Tag
		if err := db.First(&got, "id = ?", tag.ID).Error; err != nil || got.UsedCount != []int{3, 3, 0}[step] {
			t.Fatalf("tags %v %v", got, err)
		}
	}
	var logs int64
	if err := db.Model(&model.AccountLog{}).Count(&logs).Error; err != nil || logs != 3 {
		t.Fatalf("metadata replayed logs %d %v", logs, err)
	}
}

func TestTransactionBatchUpdateRejectsUnsafeChanges(t *testing.T) {
	svc, repos, user := newTransactionTestService(t)
	db := repos.Transaction.DB()
	from := createAccountForTest(t, repos, user, 100)
	other := model.User{Username: "other", PasswordHash: "hash"}
	if err := repos.User.Create(&other); err != nil {
		t.Fatal(err)
	}
	foreign := createAccountForTest(t, repos, other.ID, 10)
	archived := createAccountForTest(t, repos, user, 0)
	managed := createTypedAccountForTest(t, repos, user, "credit", 0)
	if err := db.Model(&model.Account{}).Where("id = ?", archived).Update("is_archived", true).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&model.Account{}).Where("id = ?", managed).Update("debt_tracking_mode", model.DebtModeManaged).Error; err != nil {
		t.Fatal(err)
	}
	cat := model.Category{ID: "own", Type: "expense", UserID: user, Name: "交通"}
	theirCat := model.Category{ID: "foreign", Type: "expense", UserID: other.ID, Name: "餐饮"}
	for _, obj := range []any{&cat, &theirCat, &model.Tag{ID: "other-tag", Name: "外", UserID: other.ID}} {
		if err := db.Create(obj).Error; err != nil {
			t.Fatal(err)
		}
	}
	create := func(kind string) *model.Transaction {
		row, err := svc.Create(user, CreateTransactionRequest{AccountID: from, Type: kind, Amount: 1, TransactionDate: "2026-05-01"})
		if err != nil {
			t.Fatal(err)
		}
		return row
	}
	a, b := create("expense"), create("income")
	reject := func(r TransactionBatchUpdateRequest, want error) {
		t.Helper()
		if n, err := svc.BatchUpdate(user, r); n != 0 || !errors.Is(err, want) {
			t.Fatalf("got %d %v want %v", n, err, want)
		}
		row, err := svc.GetByID(a.ID, user)
		if err != nil || batchItem(row) != batchItem(a) {
			t.Fatalf("first row changed: %v %v", row, err)
		}
	}
	items := []TransactionBatchUpdateItem{batchItem(a), batchItem(b)}
	reject(TransactionBatchUpdateRequest{Items: items, CategoryID: &cat.ID}, ErrCategoryTypeMismatch)
	reject(TransactionBatchUpdateRequest{Items: items, CategoryID: &theirCat.ID}, ErrCategoryNotFound)
	reject(TransactionBatchUpdateRequest{Items: items, Tags: []string{"外"}}, ErrTagNotFound)
	for _, id := range []string{archived, foreign} {
		reject(TransactionBatchUpdateRequest{Items: items, AccountID: &id}, ErrAccountNotFound)
	}
	reject(TransactionBatchUpdateRequest{Items: items, AccountID: &managed}, ErrManagedTransactionImmutable)
	items[1].ExpectedRevision = "stale"
	reject(TransactionBatchUpdateRequest{Items: items, Tags: []string{}}, ErrTransactionEditConflict)
	for _, change := range []map[string]any{
		{"source": "system"}, {"source": "unknown"}, {"type": "transfer"}, {"debt_operation_id": "debt"}, {"lending_id": "loan"}, {"reminder_id": "reminder"}, {"recurring_id": "recurring"}, {"principal_amount_cents": 1},
	} {
		row := create("expense")
		if err := db.Model(&model.Transaction{}).Where("id = ?", row.ID).Updates(change).Error; err != nil {
			t.Fatal(err)
		}
		row, err := svc.GetByID(row.ID, user)
		if err != nil {
			t.Fatal(err)
		}
		items[1] = batchItem(row)
		want := ErrManagedTransactionImmutable
		if row.Source == "system" {
			want = ErrSystemTransactionImmutable
		}
		reject(TransactionBatchUpdateRequest{Items: items, CategoryID: &cat.ID}, want)
	}
}
