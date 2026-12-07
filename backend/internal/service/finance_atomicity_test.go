package service

import (
	"encoding/json"
	"errors"
	"reflect"
	"sort"
	"strings"
	"testing"

	"github.com/sky/personal-ledger/internal/finance"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
	"github.com/sky/personal-ledger/internal/repository"
	"gorm.io/gorm"
)

// Post-implementation integration regressions, not a claim of a prior RED run.
// Whole yuan and their integer cents are exactly representable in the legacy
// DTO here; adding 20 yuan crosses the supported range without a sub-cent edge.
const financeAtomicityHighWhole = 90_071_992_547_400

func TestFinanceAtomicityTransferSecondSideFailureRollsBackAndRetriesSameIntent(t *testing.T) {
	svc, repos, user := newTransactionTestService(t)
	db := repos.Account.DB()
	source := createAccountForTest(t, repos, user, 1000)
	target := financeAtomicityHighAccount(t, repos, user)
	createTransactionTagForTest(t, repos, user, "atomic-transfer", 0)
	req := CreateTransactionRequest{
		Type: "transfer", Amount: 20, AccountID: source, ToAccountID: &target,
		TransactionDate: "2026-11-06", Tags: `["atomic-transfer"]`, IdempotencyKey: "atomic-transfer-intent",
	}
	before := financeAtomicitySnapshot(t, db, user)
	var attemptedID string
	observed := financeAtomicityObserveOverflow(t, db, target, func(tx *gorm.DB) {
		financeAtomicityRequireBalance(t, tx, user, source, 98000)
		financeAtomicityRequireBalance(t, tx, user, target, financeAtomicityHighWhole*100)
		var staged model.Transaction
		if err := tx.First(&staged, "user_id = ? AND account_id = ? AND to_account_id = ? AND type = ?", user, source, target, "transfer").Error; err != nil {
			t.Fatalf("second-side balance check has no staged transfer: %v", err)
		}
		attemptedID = staged.ID
		stage := financeAtomicitySnapshot(t, tx, user)
		financeAtomicityRequireCounts(t, stage, 1, 1, 1)
		if stage["repayment_requests"][0]["target_id"] != attemptedID {
			t.Fatal("transfer claim did not reserve the staged transaction")
		}
		sourceLog := requireAccountLog(t, repository.NewRepositories(tx), user, attemptedID, source, "transfer_out")
		if sourceLog.BalanceBefore != 1000 || sourceLog.BalanceAfter != 980 {
			t.Fatalf("first transfer side was not staged: %+v", sourceLog)
		}
	})
	_, err := svc.Create(user, req)
	financeAtomicityRequireRangeFailure(t, err, observed)
	financeAtomicityRequireUnchanged(t, before, financeAtomicitySnapshot(t, db, user))
	requireTransactionTagUsedCount(t, repos, user, "atomic-transfer", 0)

	// Make room through a separate legitimate expense. Neither the original key
	// nor its payload changes, so this also detects a leaked failed request claim.
	if _, err := svc.Create(user, CreateTransactionRequest{
		Type: "expense", Amount: 100, AccountID: target, TransactionDate: "2026-11-06",
	}); err != nil {
		t.Fatal(err)
	}
	committed, err := svc.Create(user, req)
	if err != nil || committed == nil || committed.ID != attemptedID {
		t.Fatalf("same intent could not retry after rollback: transaction=%+v err=%v", committed, err)
	}
	financeAtomicityRequireBalance(t, db, user, source, 98000)
	financeAtomicityRequireBalance(t, db, user, target, (financeAtomicityHighWhole-80)*100)
	requireTransactionTagUsedCount(t, repos, user, "atomic-transfer", 1)
	afterRetry := financeAtomicitySnapshot(t, db, user)
	financeAtomicityRequireCounts(t, afterRetry, 2, 3, 1)
	for _, side := range []struct{ account, kind string }{{source, "transfer_out"}, {target, "transfer_in"}} {
		log := requireAccountLog(t, repos, user, committed.ID, side.account, side.kind)
		if log.Amount != 20 {
			t.Fatalf("retry log lost original amount: %+v", log)
		}
	}
	replay, err := svc.Create(user, req)
	if err != nil || replay == nil || replay.ID != committed.ID {
		t.Fatalf("committed intent did not replay: transaction=%+v err=%v", replay, err)
	}
	financeAtomicityRequireUnchanged(t, afterRetry, financeAtomicitySnapshot(t, db, user))
}

func TestFinanceAtomicityEditReplacementOverflowRestoresOriginal(t *testing.T) {
	svc, repos, user := newTransactionTestService(t)
	db := repos.Account.DB()
	originalAccount := createAccountForTest(t, repos, user, 1000)
	target := financeAtomicityHighAccount(t, repos, user)
	createTransactionTagForTest(t, repos, user, "before-edit", 0)
	createTransactionTagForTest(t, repos, user, "after-edit", 0)
	original, err := svc.Create(user, CreateTransactionRequest{
		Type: "income", Amount: 20, AccountID: originalAccount, TransactionDate: "2026-11-06",
		Tags: `["before-edit"]`, Remark: "original", IdempotencyKey: "atomic-edit-original",
	})
	if err != nil {
		t.Fatal(err)
	}
	before := financeAtomicitySnapshot(t, db, user)
	observed := financeAtomicityObserveOverflow(t, db, target, func(tx *gorm.DB) {
		financeAtomicityRequireBalance(t, tx, user, originalAccount, 100000)
		financeAtomicityRequireBalance(t, tx, user, target, financeAtomicityHighWhole*100)
		var replacement model.Transaction
		if err := tx.First(&replacement, "id = ? AND user_id = ?", original.ID, user).Error; err != nil {
			t.Fatal(err)
		}
		if replacement.AccountID != target || replacement.Amount != 20 || replacement.Tags != `["after-edit"]` || replacement.Remark != "replacement" {
			t.Fatalf("replacement row was not staged before overflow: %+v", replacement)
		}
		rollback := requireAccountLog(t, repository.NewRepositories(tx), user, original.ID, originalAccount, "rollback")
		if rollback.BalanceBefore != 1020 || rollback.BalanceAfter != 1000 {
			t.Fatalf("old financial effect was not reversed: %+v", rollback)
		}
	})
	_, err = svc.UpdateWithRevision(original.ID, user, CreateTransactionRequest{
		Type: "income", Amount: 20, AccountID: target, TransactionDate: "2026-11-06",
		Tags: `["after-edit"]`, Remark: "replacement", ExpectedRevision: TransactionEditVersion(original),
	})
	financeAtomicityRequireRangeFailure(t, err, observed)
	financeAtomicityRequireUnchanged(t, before, financeAtomicitySnapshot(t, db, user))
	requireTransactionTagUsedCount(t, repos, user, "before-edit", 1)
	requireTransactionTagUsedCount(t, repos, user, "after-edit", 0)
	restored, err := svc.GetByID(original.ID, user)
	if err != nil || TransactionEditVersion(restored) != TransactionEditVersion(original) {
		t.Fatalf("failed replacement changed the original revision: transaction=%+v err=%v", restored, err)
	}
}

func TestFinanceAtomicityBatchDeleteLaterOverflowRestoresEarlierDelete(t *testing.T) {
	svc, repos, user := newTransactionTestService(t)
	db := repos.Account.DB()
	createTransactionTagForTest(t, repos, user, "atomic-batch", 0)
	var rows []*model.Transaction
	for _, key := range []string{"atomic-delete-one", "atomic-delete-two"} {
		account := createAccountForTest(t, repos, user, 1000)
		row, err := svc.Create(user, CreateTransactionRequest{
			Type: "expense", Amount: 20, AccountID: account, TransactionDate: "2026-11-06",
			Tags: `["atomic-batch"]`, IdempotencyKey: key,
		})
		if err != nil {
			t.Fatal(err)
		}
		rows = append(rows, row)
	}
	// The service sorts IDs, so choose the overflow account after observing the
	// actual generated IDs instead of relying on random UUID ordering.
	sort.Slice(rows, func(i, j int) bool { return rows[i].ID < rows[j].ID })
	first, last := rows[0], rows[1]
	if _, err := svc.Create(user, CreateTransactionRequest{
		Type: "income", Amount: financeAtomicityHighWhole - 980, AccountID: last.AccountID,
		TransactionDate: "2026-11-06", Remark: "later income makes expense reversal overflow",
	}); err != nil {
		t.Fatal(err)
	}
	financeAtomicityRequireBalance(t, db, user, last.AccountID, financeAtomicityHighWhole*100)
	before := financeAtomicitySnapshot(t, db, user)
	observed := financeAtomicityObserveOverflow(t, db, last.AccountID, func(tx *gorm.DB) {
		var pending model.Transaction
		if err := tx.First(&pending, "id = ? AND user_id = ?", last.ID, user).Error; err != nil {
			t.Fatalf("later reversal lost its original transaction before balance validation: %v", err)
		}
		var deleted model.Transaction
		if err := tx.Unscoped().First(&deleted, "id = ? AND user_id = ?", first.ID, user).Error; err != nil {
			t.Fatal(err)
		}
		if !deleted.DeletedAt.Valid {
			t.Fatal("first batch item was not deleted before the later failure")
		}
		financeAtomicityRequireBalance(t, tx, user, first.AccountID, 100000)
		txRepos := repository.NewRepositories(tx)
		requireTransactionTagUsedCount(t, txRepos, user, "atomic-batch", 1)
		rollback := requireAccountLog(t, txRepos, user, first.ID, first.AccountID, "rollback")
		if rollback.BalanceBefore != 980 || rollback.BalanceAfter != 1000 {
			t.Fatalf("first batch reversal was not staged: %+v", rollback)
		}
	})
	err := svc.DeleteBatchWithRevisions([]string{last.ID, first.ID}, user, map[string]string{
		first.ID: TransactionEditVersion(first), last.ID: TransactionEditVersion(last),
	})
	financeAtomicityRequireRangeFailure(t, err, observed)
	financeAtomicityRequireUnchanged(t, before, financeAtomicitySnapshot(t, db, user))
	requireTransactionTagUsedCount(t, repos, user, "atomic-batch", 2)
	for _, original := range rows {
		restored, err := svc.GetByID(original.ID, user)
		if err != nil || TransactionEditVersion(restored) != TransactionEditVersion(original) {
			t.Fatalf("batch rollback lost an original row: transaction=%+v err=%v", restored, err)
		}
	}
}

func TestFinanceAtomicityImportLaterOverflowRestoresEarlierRow(t *testing.T) {
	f := newTransactionImportFixture(t)
	db, user := f.repos.Account.DB(), f.user.ID
	target := financeAtomicityHighAccount(t, f.repos, user)
	createTransactionTagForTest(t, f.repos, user, "atomic-import", 0)
	payload, err := json.Marshal([]TransactionImportInput{
		{Type: "expense", Amount: 20, AccountID: f.account.ID, CategoryID: f.expenseCategory.ID,
			TransactionDate: "2026-11-06", Tags: `["atomic-import"]`, Remark: "first row"},
		{Type: "income", Amount: 20, AccountID: target, TransactionDate: "2026-11-06", Remark: "later overflow"},
	})
	if err != nil {
		t.Fatal(err)
	}
	preview, err := f.service.Preview(user, "atomicity.json", strings.NewReader(string(payload)))
	if err != nil || preview == nil || preview.ValidRows != 2 || preview.InvalidRows != 0 || preview.DuplicateRows != 0 {
		t.Fatalf("import fixture did not pass preflight: preview=%+v err=%v", preview, err)
	}
	validated, err := f.service.Validate(user, preview.ID)
	if err != nil || validated == nil || validated.Status != "validated" || validated.ValidRows != 2 {
		t.Fatalf("validate import: preview=%+v err=%v", validated, err)
	}
	before := financeAtomicitySnapshot(t, db, user)
	observed := financeAtomicityObserveOverflow(t, db, target, func(tx *gorm.DB) {
		financeAtomicityRequireBalance(t, tx, user, f.account.ID, 8000)
		financeAtomicityRequireBalance(t, tx, user, target, financeAtomicityHighWhole*100)
		txRepos := repository.NewRepositories(tx)
		requireTransactionTagUsedCount(t, txRepos, user, "atomic-import", 1)
		var first model.Transaction
		if err := tx.First(&first, "user_id = ? AND source = ? AND remark = ?", user, "import", "first row").Error; err != nil {
			t.Fatal(err)
		}
		if first.ImportFingerprint == nil || *first.ImportFingerprint == "" {
			t.Fatal("first imported row had no staged deduplication evidence")
		}
		firstLog := requireAccountLog(t, txRepos, user, first.ID, f.account.ID, "expense")
		if firstLog.BalanceBefore != 100 || firstLog.BalanceAfter != 80 {
			t.Fatalf("first imported row did not finish its financial write: %+v", firstLog)
		}
		var batch model.TransactionImportBatch
		if err := tx.First(&batch, "id = ? AND user_id = ?", preview.ID, user).Error; err != nil || batch.Status != "committing" {
			t.Fatalf("batch was not claimed in the transaction: batch=%+v err=%v", batch, err)
		}
		financeAtomicityRequireCounts(t, financeAtomicitySnapshot(t, tx, user), 2, 1, 0)
	})
	_, err = f.service.Commit(user, preview.ID)
	financeAtomicityRequireRangeFailure(t, err, observed)
	financeAtomicityRequireUnchanged(t, before, financeAtomicitySnapshot(t, db, user))
	requireTransactionTagUsedCount(t, f.repos, user, "atomic-import", 0)

	// Reload the same batch from persistence to exclude an in-memory-only retry.
	restarted := NewTransactionImportService(f.service.transactions)
	state, err := restarted.Get(user, preview.ID)
	if err != nil || state == nil || state.Status != "validated" || state.CreatedRows != 0 || state.DuplicateRows != 0 {
		t.Fatalf("failed import left a consumed batch: state=%+v err=%v", state, err)
	}
	if _, err := f.service.transactions.Create(user, CreateTransactionRequest{
		Type: "expense", Amount: 100, AccountID: target, TransactionDate: "2026-11-06",
	}); err != nil {
		t.Fatal(err)
	}
	committed, err := restarted.Commit(user, preview.ID)
	if err != nil || committed == nil || committed.Status != "committed" || committed.CreatedRows != 2 || committed.DuplicateRows != 0 {
		t.Fatalf("same import batch could not retry: preview=%+v err=%v", committed, err)
	}
	financeAtomicityRequireBalance(t, db, user, f.account.ID, 8000)
	financeAtomicityRequireBalance(t, db, user, target, (financeAtomicityHighWhole-80)*100)
	requireTransactionTagUsedCount(t, f.repos, user, "atomic-import", 1)
	financeAtomicityRequireCounts(t, financeAtomicitySnapshot(t, db, user), 3, 3, 0)
}

func financeAtomicityHighAccount(t *testing.T, repos *repository.Repositories, user uint) string {
	t.Helper()
	amount := money.Amount(financeAtomicityHighWhole)
	encoded, err := json.Marshal(amount)
	var decoded money.Amount
	if err != nil || json.Unmarshal(encoded, &decoded) != nil || decoded != amount || decoded.Cents() != financeAtomicityHighWhole*100 {
		t.Fatalf("large whole-yuan fixture is not lossless: encoded=%s err=%v", encoded, err)
	}
	id := createAccountForTest(t, repos, user, float64(amount))
	financeAtomicityRequireBalance(t, repos.Account.DB(), user, id, financeAtomicityHighWhole*100)
	return id
}

// Observe the natural late failure with logging enabled. This callback only
// reads the same transaction; it never injects an error or changes production
// state. Logging now reads raw cents and rejects the result before constructing
// a log. Observe that read, retaining all staged-effect and rollback assertions.
func financeAtomicityObserveOverflow(t *testing.T, db *gorm.DB, account string, inspect func(*gorm.DB)) *bool {
	t.Helper()
	seen := false
	const callback = "test:finance_atomicity_observe_overflow"
	if err := db.Callback().Query().After("gorm:query").Register(callback, func(query *gorm.DB) {
		balance, ok := query.Statement.Dest.(*accountLogBalanceSnapshot)
		if seen || !ok || query.Error != nil || balance.ID != account || balance.Cents != financeAtomicityHighWhole*100 {
			return
		}
		seen = true
		inspect(query.Session(&gorm.Session{NewDB: true}))
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := db.Callback().Query().Remove(callback); err != nil {
			t.Error(err)
		}
	})
	return &seen
}

func financeAtomicityRequireRangeFailure(t *testing.T, err error, observed *bool) {
	t.Helper()
	_, invalidMoney := money.NewMinor(money.MaxMinorUnits + 1)
	if err == nil || !(errors.Is(err, invalidMoney) || errors.Is(err, finance.ErrBalanceRange)) {
		t.Fatalf("want a financial range failure, got %v", err)
	}
	if !*observed {
		t.Fatal("failure occurred before the required earlier mutations were observed")
	}
}

func financeAtomicityRequireBalance(t *testing.T, db *gorm.DB, user uint, account string, want int64) {
	t.Helper()
	var stored int64
	err := db.Table("accounts").Select("current_balance_cents").Where("id = ? AND user_id = ?", account, user).Row().Scan(&stored)
	if err != nil || stored != want {
		t.Fatalf("account %s persisted cents=%d want=%d err=%v", account, stored, want, err)
	}
}

// Raw rows preserve exact persisted cents, timestamps, claim hashes and import
// payloads. Table queries intentionally include tombstones: a failed operation
// must not leave even a soft-deleted transaction or a reserved fingerprint.
func financeAtomicitySnapshot(t *testing.T, db *gorm.DB, user uint) map[string][]map[string]any {
	t.Helper()
	state := make(map[string][]map[string]any)
	for _, spec := range []struct{ table, order string }{
		{"accounts", "id"}, {"transactions", "id"}, {"account_logs", "id"},
		{"tags", "id"}, {"categories", "id"}, {"transaction_import_batches", "id"},
		{"repayment_requests", "operation, target_id, key_hash"},
	} {
		var rows []map[string]any
		if err := db.Table(spec.table).Where("user_id = ?", user).Order(spec.order).Find(&rows).Error; err != nil {
			t.Fatalf("snapshot %s: %v", spec.table, err)
		}
		state[spec.table] = rows
	}
	return state
}

func financeAtomicityRequireUnchanged(t *testing.T, before, after map[string][]map[string]any) {
	t.Helper()
	for table, want := range before {
		if !reflect.DeepEqual(want, after[table]) {
			t.Errorf("failed write changed %s:\nbefore=%#v\nafter=%#v", table, want, after[table])
		}
	}
}

func financeAtomicityRequireCounts(t *testing.T, state map[string][]map[string]any, transactions, logs, claims int) {
	t.Helper()
	for table, want := range map[string]int{"transactions": transactions, "account_logs": logs, "repayment_requests": claims} {
		if got := len(state[table]); got != want {
			t.Fatalf("%s rows=%d want=%d", table, got, want)
		}
	}
}
