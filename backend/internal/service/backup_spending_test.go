package service

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/config"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
	"gorm.io/gorm"
)

func seedBackupSpending(t *testing.T, f *backupIntegrityFixture) []model.Transaction {
	t.Helper()
	accountID := createAccountForTest(t, f.repos, f.user.ID, 2000)
	principal := money.Amount(1000)
	reminder := model.Reminder{
		ID: uuid.NewString(), UserID: f.user.ID, Name: "Synthetic repayment",
		PaymentDay: 15, Principal: &principal, CurrentBalance: &principal,
		PrincipalSpendingMode: "repayment",
	}
	if err := f.db.Create(&reminder).Error; err != nil {
		t.Fatal(err)
	}
	rows := []model.Transaction{
		{Amount: 1020, PrincipalAmount: 1000, InterestAmount: 20, SpendingPolicyVersion: 1,
			SpendingAmount: moneyAmountPtr(20), PrincipalSpendingMode: "repayment", InterestSpendingMode: "new_expense"},
		{Amount: 1000, PrincipalAmount: 1000, SpendingPolicyVersion: 1,
			SpendingAmount: moneyAmountPtr(0), PrincipalSpendingMode: "repayment", InterestSpendingMode: "already_recorded"},
		{Amount: 0.01, InterestAmount: 0.01, SpendingPolicyVersion: 1,
			SpendingAmount: moneyAmountPtr(0.01), PrincipalSpendingMode: "on_payment", InterestSpendingMode: "new_expense",
			DeletedAt: gorm.DeletedAt{Time: time.Date(2026, 10, 30, 8, 0, 0, 0, time.UTC), Valid: true}},
		{Amount: 1020, PrincipalAmount: 1000, InterestAmount: 20, SpendingPolicyVersion: 1,
			SpendingAmount: moneyAmountPtr(1020), PrincipalSpendingMode: "on_payment", InterestSpendingMode: "new_expense"},
		{Amount: 1020, PrincipalAmount: 1000, InterestAmount: 20, SpendingPolicyVersion: 1,
			SpendingAmount: moneyAmountPtr(1000), PrincipalSpendingMode: "on_payment", InterestSpendingMode: "already_recorded"},
		{Amount: 1020, PrincipalAmount: 1000, InterestAmount: 20, SpendingPolicyVersion: 1,
			SpendingAmount: moneyAmountPtr(0), PrincipalSpendingMode: "repayment", InterestSpendingMode: "already_recorded"},
		{Amount: 1020, PrincipalAmount: 1000, InterestAmount: 20},
	}
	for i := range rows {
		row := &rows[i]
		row.ID, row.UserID, row.AccountID = uuid.NewString(), f.user.ID, accountID
		row.Type, row.Source, row.ReminderID = "expense", "reminder", &reminder.ID
		row.TransactionDate = time.Date(2026, 10, 25, 8, i, 0, 0, time.UTC)
		row.CreatedAt, row.UpdatedAt = row.TransactionDate, row.TransactionDate
		if err := f.db.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}
	return rows
}

func backupSpendingWire(t *testing.T, backup *FullBackupData) map[string]any {
	t.Helper()
	raw, err := json.Marshal(backup)
	if err != nil {
		t.Fatal(err)
	}
	var wire map[string]any
	if err := json.Unmarshal(raw, &wire); err != nil {
		t.Fatal(err)
	}
	return wire
}

// Build the proposed wire contract independently, so rejection tests do not
// depend on the exporter already preserving the new fields.
func completeBackupSpendingWire(t *testing.T, backup *FullBackupData) map[string]any {
	t.Helper()
	wire := backupSpendingWire(t, backup)
	wire["version"] = "2.10"
	requests := wire["repayment_requests"]
	if requests == nil {
		requests = []any{}
	}
	wire["repayment_requests"] = requests
	wire["repayment_request_count"] = len(backup.RepaymentRequests)
	for _, item := range wire["transactions"].([]any) {
		value := item.(map[string]any)
		for _, row := range backup.Transactions {
			if value["id"] == row.ID {
				value["spending_policy_version"] = row.SpendingPolicyVersion
				value["spending_amount"] = row.SpendingAmount
				value["principal_spending_mode"] = row.PrincipalSpendingMode
				value["interest_spending_mode"] = row.InterestSpendingMode
			}
		}
	}
	for _, item := range wire["reminders"].([]any) {
		value := item.(map[string]any)
		for _, row := range backup.Reminders {
			if value["id"] == row.ID {
				value["principal_spending_mode"] = row.PrincipalSpendingMode
			}
		}
	}
	return wire
}

func TestBackupSpendingRoundTripKeepsZeroLegacyAndTombstones(t *testing.T) {
	source := newBackupIntegrityFixture(t)
	original := seedBackupSpending(t, source)
	before := append([]model.Transaction(nil), original...)
	backup, err := source.service.CreateBackup(source.user.ID)
	if err != nil {
		t.Fatal(err)
	}
	if backup.Version != "2.10" {
		t.Fatalf("spending policy exported as %s; an old reader would lose its meaning", backup.Version)
	}
	wire := backupSpendingWire(t, backup)
	for _, raw := range wire["transactions"].([]any) {
		row := raw.(map[string]any)
		for _, field := range []string{"spending_policy_version", "spending_amount", "principal_spending_mode", "interest_spending_mode", "import_fingerprint", "deleted_at"} {
			if _, present := row[field]; !present {
				t.Errorf("transaction %v omitted %s", row["id"], field)
			}
		}
	}
	target := newBackupIntegrityFixture(t)
	user := model.User{Username: "spending-target", PasswordHash: "synthetic"}
	if err := target.db.Create(&user).Error; err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if err := target.service.RestoreBackup(user.ID, writeBackupFile(t, backup)); err != nil {
			t.Fatalf("restore %d: %v", i, err)
		}
	}
	for i, expected := range original {
		var got model.Transaction
		if err := target.db.Unscoped().First(&got, "id = ?", expected.ID).Error; err != nil {
			t.Fatal(err)
		}
		expected.UserID = user.ID
		if !reflect.DeepEqual(got, expected) {
			t.Errorf("restored spending or financial facts changed: got %#v want %#v", got, expected)
		}
		var unchanged model.Transaction
		if err := source.db.Unscoped().First(&unchanged, "id = ?", before[i].ID).Error; err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(unchanged, before[i]) {
			t.Error("backup export mutated source history")
		}
	}
	var reminder model.Reminder
	if err := target.db.First(&reminder, "id = ?", *original[0].ReminderID).Error; err != nil {
		t.Fatal(err)
	}
	if reminder.PrincipalSpendingMode != "repayment" || reminder.UserID != user.ID {
		t.Fatalf("restored reminder default/owner = %q/%d", reminder.PrincipalSpendingMode, reminder.UserID)
	}
}

func TestBackupSpendingDefaultAloneRequiresNewVersion(t *testing.T) {
	for _, deleted := range []bool{false, true} {
		name := "active"
		if deleted {
			name = "tombstone"
		}
		t.Run(name, func(t *testing.T) {
			f := newBackupIntegrityFixture(t)
			reminder := model.Reminder{ID: uuid.NewString(), UserID: f.user.ID, Name: "Default only", PaymentDay: 10, PrincipalSpendingMode: "on_payment"}
			if err := f.db.Create(&reminder).Error; err != nil {
				t.Fatal(err)
			}
			if deleted {
				if err := f.db.Delete(&reminder).Error; err != nil {
					t.Fatal(err)
				}
			}
			backup, err := f.service.CreateBackup(f.user.ID)
			if err != nil {
				t.Fatal(err)
			}
			if backup.Version != "2.10" {
				t.Fatalf("reminder default was exported under %s", backup.Version)
			}
			if err := f.service.RestoreBackup(f.user.ID, writeBackupFile(t, backup)); err != nil {
				t.Fatal(err)
			}
			var got model.Reminder
			if err := f.db.Unscoped().First(&got, "id = ?", reminder.ID).Error; err != nil ||
				got.PrincipalSpendingMode != "on_payment" || got.DeletedAt.Valid != deleted {
				t.Fatalf("default/tombstone not restored: %#v %v", got, err)
			}
		})
	}
}

func TestBackupSpendingLegacyCannotSilentlyCarryNewFields(t *testing.T) {
	f := newBackupIntegrityFixture(t)
	accountID := createAccountForTest(t, f.repos, f.user.ID, 100)
	tx := model.Transaction{ID: uuid.NewString(), UserID: f.user.ID, AccountID: accountID, Type: "expense", Amount: 1, TransactionDate: time.Now()}
	reminder := model.Reminder{ID: uuid.NewString(), UserID: f.user.ID, Name: "Legacy", PaymentDay: 10}
	for _, row := range []any{&tx, &reminder} {
		if err := f.db.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}
	backup, err := f.service.CreateBackup(f.user.ID)
	if err != nil {
		t.Fatal(err)
	}
	for _, version := range []string{"2.1", "2.2", "2.3", "2.4", "2.5", "2.6", "2.7", "2.8", "2.9"} {
		t.Run(version, func(t *testing.T) {
			legacy := *backup
			legacy.Version = version
			if version == "2.1" {
				legacy.Attachments = nil
			}
			if version == "2.6" || version == "2.7" {
				legacy.Inventory = &inventoryBackupData{Categories: []backupInventoryCategory{}, Items: []backupInventoryItem{}, Batches: []backupInventoryBatch{}, Requests: []backupInventoryRequest{}}
			}
			if version == "2.9" {
				legacy.RepaymentRequests = []model.RepaymentRequest{}
			}
			base := backupSpendingWire(t, &legacy)
			if version == "2.9" {
				base["repayment_requests"] = []any{}
			}
			payload, _ := json.Marshal(base)
			var decoded FullBackupData
			if err := json.Unmarshal(payload, &decoded); err != nil {
				t.Fatalf("legacy control cannot decode: %v", err)
			}
			if decoded.Transactions[0].SpendingPolicyVersion != 0 || decoded.Transactions[0].SpendingAmount != nil || decoded.Reminders[0].PrincipalSpendingMode != "" {
				t.Fatal("legacy input acquired a new meaning")
			}
			for _, collection := range []string{"transactions", "reminders"} {
				for _, field := range []string{"spending_policy_version", "spending_amount", "principal_spending_mode", "interest_spending_mode", "SpendingPolicyVersion", "SPENDING_AMOUNT"} {
					for _, value := range []struct {
						name string
						raw  any
					}{{"null", nil}, {"zero", 0}, {"empty", ""}} {
						t.Run(collection+"/"+field+"/"+value.name, func(t *testing.T) {
							var wire map[string]any
							if err := json.Unmarshal(payload, &wire); err != nil {
								t.Fatal(err)
							}
							wire[collection].([]any)[0].(map[string]any)[field] = value.raw
							raw, _ := json.Marshal(wire)
							if err := json.Unmarshal(raw, &decoded); !errors.Is(err, ErrInvalidBackupFormat) {
								t.Fatalf("legacy new field silently accepted: %v", err)
							}
						})
					}
				}
			}
		})
	}
}

func TestBackupSpendingRejectsMalformedPolicyBeforeReplacingData(t *testing.T) {
	source := newBackupIntegrityFixture(t)
	original := seedBackupSpending(t, source)
	request := model.RepaymentRequest{
		UserID: source.user.ID, Operation: "reminder", TargetID: *original[0].ReminderID,
		KeyHash: strings.Repeat("a", 64), PayloadHash: strings.Repeat("b", 64),
	}
	if err := source.db.Create(&request).Error; err != nil {
		t.Fatal(err)
	}
	backup, err := source.service.CreateBackup(source.user.ID)
	if err != nil {
		t.Fatal(err)
	}
	valid, err := json.Marshal(completeBackupSpendingWire(t, backup))
	if err != nil {
		t.Fatal(err)
	}
	target := newBackupIntegrityFixture(t)
	sentinel := createAccountForTest(t, target.repos, target.user.ID, 73)
	before, err := target.repos.Account.GetByID(sentinel)
	if err != nil {
		t.Fatal(err)
	}
	cases := map[string]func(map[string]any, map[string]any){
		"unknown backup":     func(w, _ map[string]any) { w["version"] = "2.11" },
		"unknown policy":     func(_, r map[string]any) { r["spending_policy_version"] = 2 },
		"null policy":        func(_, r map[string]any) { r["spending_policy_version"] = nil },
		"null amount":        func(_, r map[string]any) { r["spending_amount"] = nil },
		"negative amount":    func(_, r map[string]any) { r["spending_amount"] = -0.01 },
		"wrong amount":       func(_, r map[string]any) { r["spending_amount"] = 19.99 },
		"subcent amount":     func(_, r map[string]any) { r["spending_amount"] = 0.001 },
		"unknown principal":  func(_, r map[string]any) { r["principal_spending_mode"] = "guess" },
		"empty principal":    func(_, r map[string]any) { r["principal_spending_mode"] = "" },
		"unknown interest":   func(_, r map[string]any) { r["interest_spending_mode"] = "guess" },
		"empty interest":     func(_, r map[string]any) { r["interest_spending_mode"] = "" },
		"null interest":      func(_, r map[string]any) { r["interest_spending_mode"] = nil },
		"legacy with amount": func(_, r map[string]any) { r["spending_policy_version"] = 0 },
		"wrong split":        func(_, r map[string]any) { r["principal_amount"] = 999 },
		"subcent principal":  func(_, r map[string]any) { r["principal_amount"] = 1000.001 },
		"subcent payment":    func(_, r map[string]any) { r["amount"] = 1020.001 },
		"wrong type":         func(_, r map[string]any) { r["type"] = "income" },
		"wrong source":       func(_, r map[string]any) { r["source"] = "manual" },
		"missing reminder":   func(_, r map[string]any) { r["reminder_id"] = nil },
		"managed origin":     func(_, r map[string]any) { r["debt_operation_id"] = uuid.NewString() },
		"bad default": func(w, _ map[string]any) {
			w["reminders"].([]any)[0].(map[string]any)["principal_spending_mode"] = "guess"
		},
		"null default":             func(w, _ map[string]any) { w["reminders"].([]any)[0].(map[string]any)["principal_spending_mode"] = nil },
		"missing requests":         func(w, _ map[string]any) { delete(w, "repayment_requests") },
		"null requests":            func(w, _ map[string]any) { w["repayment_requests"] = nil },
		"missing request count":    func(w, _ map[string]any) { delete(w, "repayment_request_count") },
		"mismatched request count": func(w, _ map[string]any) { w["repayment_request_count"] = 2 },
		"null request count":       func(w, _ map[string]any) { w["repayment_request_count"] = nil },
		"negative request count":   func(w, _ map[string]any) { w["repayment_request_count"] = -1 },
		"missing tombstone":        func(_, r map[string]any) { delete(r, "deleted_at") },
		"missing fingerprint":      func(_, r map[string]any) { delete(r, "import_fingerprint") },
		"lost request":             func(w, _ map[string]any) { w["repayment_requests"] = []any{} },
		"malformed request hash": func(w, _ map[string]any) {
			w["repayment_requests"].([]any)[0].(map[string]any)["key_hash"] = "not-a-hash"
		},
		"uppercase request hash": func(w, _ map[string]any) {
			w["repayment_requests"].([]any)[0].(map[string]any)["payload_hash"] = strings.Repeat("B", 64)
		},
		"missing request target": func(w, _ map[string]any) {
			w["repayment_requests"].([]any)[0].(map[string]any)["target_id"] = uuid.NewString()
		},
		"unknown request operation": func(w, _ map[string]any) {
			w["repayment_requests"].([]any)[0].(map[string]any)["operation"] = "unknown"
		},
		"foreign request owner": func(w, _ map[string]any) {
			w["repayment_requests"].([]any)[0].(map[string]any)["user_id"] = source.user.ID + 1
		},
		"duplicate request": func(w, _ map[string]any) {
			rows := w["repayment_requests"].([]any)
			w["repayment_requests"] = append(rows, rows[0])
			w["repayment_request_count"] = 2
		},
	}
	for _, field := range []string{"spending_policy_version", "spending_amount", "principal_spending_mode", "interest_spending_mode"} {
		field := field
		cases["missing "+field] = func(_, r map[string]any) { delete(r, field) }
	}
	for name, mutate := range cases {
		t.Run(name, func(t *testing.T) {
			var wire map[string]any
			if err := json.Unmarshal(valid, &wire); err != nil {
				t.Fatal(err)
			}
			var row map[string]any
			for _, raw := range wire["transactions"].([]any) {
				if raw.(map[string]any)["id"] == original[0].ID {
					row = raw.(map[string]any)
				}
			}
			mutate(wire, row)
			raw, _ := json.Marshal(wire)
			if err := target.service.RestoreBackup(target.user.ID, writeRawBackupFile(t, raw)); !errors.Is(err, ErrInvalidBackupFormat) {
				t.Fatalf("malformed policy accepted: %v", err)
			}
			after, err := target.repos.Account.GetByID(sentinel)
			if err != nil || !reflect.DeepEqual(before, after) {
				t.Fatalf("rejection changed target: %#v %v", after, err)
			}
		})
	}
	for _, fields := range [][2]string{
		{"spending_policy_version", "SpendingPolicyVersion"},
		{"spending_amount", "SPENDING_AMOUNT"},
		{"principal_spending_mode", "PrincipalSpendingMode"},
		{"interest_spending_mode", "INTEREST_SPENDING_MODE"},
	} {
		t.Run("alias "+fields[1], func(t *testing.T) {
			bad := strings.Replace(string(valid), `"`+fields[0]+`":`, `"`+fields[1]+`":`, 1)
			if err := target.service.RestoreBackup(target.user.ID, writeRawBackupFile(t, []byte(bad))); !errors.Is(err, ErrInvalidBackupFormat) {
				t.Fatalf("non-canonical policy field accepted: %v", err)
			}
		})
	}
	for _, field := range []string{"spending_policy_version", "spending_amount", "principal_spending_mode", "interest_spending_mode"} {
		t.Run("duplicate "+field, func(t *testing.T) {
			bad := strings.Replace(string(valid), `"`+field+`":`, `"`+field+`":null,"`+field+`":`, 1)
			if err := target.service.RestoreBackup(target.user.ID, writeRawBackupFile(t, []byte(bad))); !errors.Is(err, ErrInvalidBackupFormat) {
				t.Fatalf("duplicate policy field accepted: %v", err)
			}
		})
	}
}

func TestBackupSpendingDeletedTransactionsAloneRequireNewVersion(t *testing.T) {
	source := newBackupIntegrityFixture(t)
	seedBackupSpending(t, source)
	if err := source.db.Model(&model.Reminder{}).Where("user_id = ?", source.user.ID).Update("principal_spending_mode", "").Error; err != nil {
		t.Fatal(err)
	}
	if err := source.db.Where("user_id = ? AND spending_policy_version = ?", source.user.ID, 1).Delete(&model.Transaction{}).Error; err != nil {
		t.Fatal(err)
	}
	backup, err := source.service.CreateBackup(source.user.ID)
	if err != nil || backup.Version != "2.10" {
		t.Fatalf("new tombstone facts were downgraded: %#v %v", backup, err)
	}
	target := newBackupIntegrityFixture(t)
	if err := target.service.RestoreBackup(target.user.ID, writeBackupFile(t, backup)); err != nil {
		t.Fatal(err)
	}
	var rows []model.Transaction
	if err := target.db.Unscoped().Where("spending_policy_version = ?", 1).Find(&rows).Error; err != nil || len(rows) != 6 {
		t.Fatalf("new tombstones were dropped: %#v %v", rows, err)
	}
	for _, row := range rows {
		if !row.DeletedAt.Valid || row.SpendingAmount == nil {
			t.Fatalf("new tombstone lost its policy/deletion state: %#v", row)
		}
	}
}

func TestBackupSpendingCombinedEvidenceAndCrossUserPaymentReplay(t *testing.T) {
	testBackupSpendingCombinedEvidenceAndCrossUserPaymentReplay(t, false)
}

func testBackupSpendingCombinedEvidenceAndCrossUserPaymentReplay(t *testing.T, withBudgetNet bool) {
	t.Helper()
	source := newBackupIntegrityFixture(t)
	owner := source.user.ID
	imported := seedBackupImport(t, source)
	expectedVersion := "2.10"
	if withBudgetNet {
		seedBackup211BudgetRevisions(t, source)
		seedBackup211NetWorthDecisions(t, source)
		expectedVersion = "2.11"
	}
	accounts := NewAccountService(source.repos.Account)
	accountRequest := CreateAccountRequest{Name: "Synthetic managed card", Type: "credit",
		InitialBalance: 1000, DebtTrackingMode: model.DebtModeManaged, IdempotencyKey: "spending-account"}
	managed, err := accounts.Create(owner, accountRequest)
	if err != nil {
		t.Fatal(err)
	}
	cash := createAccountForTest(t, source.repos, owner, 5000)
	debts := NewDebtService(source.db)
	plan, err := debts.CreatePlan(owner, CreateDebtPlanRequest{
		Name: "Synthetic managed plan", Scope: "account", AccountID: &managed.ID,
		OriginalPrincipal: 600, OpeningPrincipal: 600, IdempotencyKey: "spending-plan",
	})
	if err != nil {
		t.Fatal(err)
	}
	debtRequest := DebtPaymentRequest{AccountID: &managed.ID, SourceKind: "account", SourceAccountID: &cash,
		Amount: 110, IdempotencyKey: "spending-managed-payment",
		Allocations: []DebtPaymentPart{{PlanID: plan.ID, Principal: 100, CashInterest: 10}}}
	debtPayment, err := debts.Pay(owner, debtRequest)
	if err != nil {
		t.Fatal(err)
	}
	legacyDebt := createTypedAccountForTest(t, source.repos, owner, "loan", 2000)
	reminders, _ := repaymentServices(source.repos)
	reminder, err := reminders.Create(owner, CreateReminderRequest{
		Name: "Synthetic payment", PaymentDay: 15, AccountID: &legacyDebt, PrincipalSpendingMode: "repayment",
	})
	if err != nil {
		t.Fatal(err)
	}
	// The payload deliberately omits modes resolved from the saved default.
	paymentRequest := RecordPaymentRequest{
		Amount: 1020, PrincipalAmount: 1000, InterestAmount: 20, AccountID: &cash,
		IdempotencyKey: "spending-payment", SpendingPolicyVersion: 1,
	}
	if _, err := reminders.RecordPayment(reminder.ID, owner, paymentRequest); err != nil {
		t.Fatal(err)
	}
	paymentID := findReminderTransactionID(t, source.repos, owner, reminder.ID)
	if err := source.db.Model(reminder).Update("principal_spending_mode", "on_payment").Error; err != nil {
		t.Fatal(err)
	}
	inventory := NewInventoryService(source.db)
	item, itemRequest := inventorySeedItem(t, inventory, owner)
	deletedCategoryRequest := CreateInventoryCategoryRequest{
		InventoryCategoryInput: InventoryCategoryInput{Name: "Synthetic empty category", Kind: "other"},
		RequestID:              "spending-deleted-category",
	}
	category, err := inventory.CreateCategory(owner, deletedCategoryRequest)
	if err != nil {
		t.Fatal(err)
	}
	if err := inventory.DeleteCategory(owner, category.ID, category.Version); err != nil {
		t.Fatal(err)
	}
	txs, _ := backupImportServices(source)
	templates := NewTemplateService(source.repos.Template, txs)
	template, templateCash := createTemplateFixture(t, templates, source.repos, owner, 100)
	templateRequest := templateRetryRequest(t, "spending-template")
	applied, err := templates.Apply(template.ID, owner, templateRequest)
	if err != nil {
		t.Fatal(err)
	}
	lendingRequest := lendingRetryRequest(t, templateCash, "spending-lending")
	lending, err := newLendingTestService(source.repos).Create(owner, lendingRequest)
	if err != nil {
		t.Fatal(err)
	}

	backup, err := source.service.CreateBackup(owner)
	if err != nil {
		t.Fatal(err)
	}
	if backup.Version != expectedVersion || len(backup.DebtOperations) == 0 || backup.Inventory == nil || len(backup.RepaymentRequests) != 4 {
		t.Fatalf("combined evidence selected an incomplete envelope: version=%s requests=%d", backup.Version, len(backup.RepaymentRequests))
	}
	target := newBackupIntegrityFixture(t)
	other := model.User{Username: "combined-target", PasswordHash: "synthetic"}
	if err := target.db.Create(&other).Error; err != nil {
		t.Fatal(err)
	}
	for attempt := 0; attempt < 2; attempt++ {
		if err := target.service.RestoreBackup(other.ID, writeBackupFile(t, backup)); err != nil {
			t.Fatal(err)
		}
	}
	before, err := target.service.CreateBackup(other.ID)
	if err != nil {
		t.Fatal(err)
	}
	for _, original := range backup.RepaymentRequests {
		var got model.RepaymentRequest
		if err := target.db.First(&got, "user_id = ? AND operation = ? AND target_id = ? AND key_hash = ?",
			other.ID, original.Operation, original.TargetID, original.KeyHash).Error; err != nil {
			t.Fatal(err)
		}
		original.UserID = other.ID
		if !reflect.DeepEqual(got, original) {
			t.Fatalf("restore rewrote request identity: got=%#v want=%#v", got, original)
		}
	}
	targetReminders, _ := repaymentServices(target.repos)
	result, err := targetReminders.RecordPayment(reminder.ID, other.ID, paymentRequest)
	if err != nil || result.TotalPaid != 1020 || result.PrincipalSpendingMode != "on_payment" {
		t.Fatalf("restored payment replay changed with current default: %#v %v", result, err)
	}
	payment, err := target.repos.Transaction.GetByID(paymentID)
	if err != nil || payment.SpendingPolicyVersion != 1 || payment.SpendingAmount == nil || *payment.SpendingAmount != 20 ||
		payment.Amount != 1020 || payment.PrincipalSpendingMode != "repayment" || payment.InterestSpendingMode != "new_expense" {
		t.Fatalf("restored payment facts changed: %#v %v", payment, err)
	}
	replayedAccount, err := NewAccountService(target.repos.Account).Create(other.ID, accountRequest)
	if err != nil || replayedAccount.ID != managed.ID {
		t.Fatalf("account replay lost creation identity: %#v %v", replayedAccount, err)
	}
	targetTxs, targetImports := backupImportServices(target)
	replayedTemplate, err := NewTemplateService(target.repos.Template, targetTxs).Apply(template.ID, other.ID, templateRequest)
	if err != nil || replayedTemplate.ID != applied.ID {
		t.Fatalf("template replay lost creation identity: %#v %v", replayedTemplate, err)
	}
	replayedLending, err := newLendingTestService(target.repos).Create(other.ID, lendingRequest)
	if err != nil || replayedLending.ID != lending.ID {
		t.Fatalf("lending replay lost creation identity: %#v %v", replayedLending, err)
	}
	replayedDebt, err := NewDebtService(target.db).Pay(other.ID, debtRequest)
	if err != nil || replayedDebt.ID != debtPayment.ID {
		t.Fatalf("managed debt replay lost evidence: %#v %v", replayedDebt, err)
	}
	replayedItem, err := NewInventoryService(target.db).CreateItem(other.ID, itemRequest)
	if err != nil || replayedItem.ID != item.ID {
		t.Fatalf("inventory replay lost evidence: %#v %v", replayedItem, err)
	}
	if _, err := NewInventoryService(target.db).CreateCategory(other.ID, deletedCategoryRequest); !errors.Is(err, ErrInventoryNotFound) {
		t.Fatalf("deleted inventory category was recreated: %v", err)
	}
	preview, err := targetImports.Preview(other.ID, "transactions.csv", strings.NewReader(backupImportCSV))
	if err != nil || preview.DuplicateRows != 1 {
		t.Fatalf("import dedup evidence lost: %#v %v", preview, err)
	}
	restoredImport, err := target.repos.Transaction.GetByID(imported.ID)
	if err != nil || restoredImport.ImportFingerprint == nil || *restoredImport.ImportFingerprint != *imported.ImportFingerprint {
		t.Fatalf("original import fingerprint changed: %#v %v", restoredImport, err)
	}
	after, err := target.service.CreateBackup(other.ID)
	if err != nil {
		t.Fatal(err)
	}
	after.ExportedAt = before.ExportedAt
	if !reflect.DeepEqual(before, after) {
		t.Fatal("same-key replays changed restored financial or inventory facts")
	}
	changed := paymentRequest
	changed.PrincipalSpendingMode = "on_payment"
	if _, err := targetReminders.RecordPayment(reminder.ID, other.ID, changed); !errors.Is(err, ErrIdempotencyConflict) {
		t.Fatalf("same key with changed policy was accepted: %v", err)
	}
}

func TestBackupSpendingDeletedPaymentReplayDoesNotReapplyAfterRestore(t *testing.T) {
	source := newBackupIntegrityFixture(t)
	cash := createAccountForTest(t, source.repos, source.user.ID, 2000)
	debt := createTypedAccountForTest(t, source.repos, source.user.ID, "loan", 1000)
	reminders, _ := repaymentServices(source.repos)
	reminder, err := reminders.Create(source.user.ID, CreateReminderRequest{
		Name: "Synthetic reversed payment", PaymentDay: 15, AccountID: &debt,
	})
	if err != nil {
		t.Fatal(err)
	}
	request := RecordPaymentRequest{
		Amount: 1020, PrincipalAmount: 1000, InterestAmount: 20, AccountID: &cash,
		IdempotencyKey: "reversed-spending-payment", SpendingPolicyVersion: 1,
		PrincipalSpendingMode: "repayment",
	}
	if _, err := reminders.RecordPayment(reminder.ID, source.user.ID, request); err != nil {
		t.Fatal(err)
	}
	paymentID := findReminderTransactionID(t, source.repos, source.user.ID, reminder.ID)
	txs, _ := backupImportServices(source)
	if err := txs.Delete(paymentID, source.user.ID); err != nil {
		t.Fatal(err)
	}
	backup, err := source.service.CreateBackup(source.user.ID)
	if err != nil {
		t.Fatal(err)
	}
	target := newBackupIntegrityFixture(t)
	other := model.User{Username: "reversed-target", PasswordHash: "synthetic"}
	if err := target.db.Create(&other).Error; err != nil {
		t.Fatal(err)
	}
	if err := target.service.RestoreBackup(other.ID, writeBackupFile(t, backup)); err != nil {
		t.Fatal(err)
	}
	before, err := target.service.CreateBackup(other.ID)
	if err != nil {
		t.Fatal(err)
	}
	targetReminders, _ := repaymentServices(target.repos)
	if _, err := targetReminders.RecordPayment(reminder.ID, other.ID, request); err != nil {
		t.Fatal(err)
	}
	after, err := target.service.CreateBackup(other.ID)
	if err != nil {
		t.Fatal(err)
	}
	after.ExportedAt = before.ExportedAt
	if !reflect.DeepEqual(before, after) {
		t.Fatal("replaying a restored reversed payment changed financial facts")
	}
	var restored model.Transaction
	if err := target.db.Unscoped().First(&restored, "id = ?", paymentID).Error; err != nil ||
		!restored.DeletedAt.Valid || restored.SpendingAmount == nil || *restored.SpendingAmount != 20 {
		t.Fatalf("restored reversed payment lost its spending/deletion facts: %#v %v", restored, err)
	}
}

func TestBackupSpendingCannotDowngradeOrExportInvalidFacts(t *testing.T) {
	f := newBackupIntegrityFixture(t)
	seedBackupSpending(t, f)
	backup, err := f.service.CreateBackup(f.user.ID)
	if err != nil {
		t.Fatal(err)
	}
	for _, version := range []string{"2.1", "2.4", "2.8", "2.9", "9.9"} {
		t.Run(version, func(t *testing.T) {
			copy := *backup
			copy.Version = version
			if _, err := json.Marshal(&copy); !errors.Is(err, ErrInvalidBackupFormat) {
				t.Fatalf("downgrade/unknown export lost policy: %v", err)
			}
		})
	}
	for _, row := range backup.Transactions {
		if row.SpendingPolicyVersion == 1 {
			if err := f.db.Unscoped().Model(&model.Transaction{}).Where("id = ?", row.ID).Update("spending_amount_cents", nil).Error; err != nil {
				t.Fatal(err)
			}
			break
		}
	}
	if _, err := f.service.CreateBackup(f.user.ID); !errors.Is(err, ErrInvalidBackupFormat) {
		t.Fatalf("export erased invalid new facts: %v", err)
	}
}

type backupPaymentMoneyCase struct {
	name, transactionID, field, entries string
	want                                money.Amount
}

func backupPaymentMoneyCases(rows []model.Transaction) []backupPaymentMoneyCase {
	var cases []backupPaymentMoneyCase
	for _, field := range []struct {
		name, mixed, original, bad string
		want                       money.Amount
	}{
		{"amount", "Amount", "1020.00", "1020.001", 1020},
		{"principal_amount", "Principal_Amount", "1000.00", "1000.001", 1000},
		{"interest_amount", "Interest_Amount", "20.00", "20.001", 20},
	} {
		for _, alias := range []string{strings.ToUpper(field.name), field.mixed} {
			canonical := fmt.Sprintf("%q:%s", field.name, field.original)
			bad := fmt.Sprintf("%q:%s", alias, field.bad)
			for _, variant := range []struct{ name, entries string }{
				{"alias", bad},
				{"canonical_then_alias", canonical + "," + bad},
				{"alias_then_canonical", bad + "," + canonical},
				{"exact_alias", fmt.Sprintf("%q:%s", alias, field.original)},
			} {
				cases = append(cases, backupPaymentMoneyCase{
					field.name + "/" + alias + "/" + variant.name, rows[0].ID, field.name, variant.entries, field.want,
				})
			}
		}
		canonical := fmt.Sprintf("%q:%s", field.name, field.original)
		cases = append(cases, backupPaymentMoneyCase{
			field.name + "/duplicate_canonical", rows[0].ID, field.name, canonical + "," + canonical, field.want,
		})
	}
	for _, field := range []struct {
		name, mixed   string
		transactionID string
	}{
		{"principal_amount", "Principal_Amount", rows[2].ID},
		{"interest_amount", "Interest_Amount", rows[1].ID},
	} {
		for _, alias := range []string{strings.ToUpper(field.name), field.mixed} {
			canonical := fmt.Sprintf("%q:0.00", field.name)
			negative := fmt.Sprintf("%q:-0.004", alias)
			for _, variant := range []struct{ name, entries string }{
				{"negative_alias", negative},
				{"negative_canonical_then_alias", canonical + "," + negative},
				{"negative_alias_then_canonical", negative + "," + canonical},
			} {
				cases = append(cases, backupPaymentMoneyCase{
					field.name + "/" + alias + "/" + variant.name, field.transactionID, field.name, variant.entries, 0,
				})
			}
		}
	}
	return cases
}

// Keep duplicate keys and their order intact; decoding the row into a map
// after injecting them would erase the malformed input before RestoreBackup.
func backupWithPaymentMoneyKeys(t *testing.T, original []byte, c backupPaymentMoneyCase) []byte {
	t.Helper()
	var envelope map[string]json.RawMessage
	if err := json.Unmarshal(original, &envelope); err != nil {
		t.Fatal(err)
	}
	var transactions []json.RawMessage
	if err := json.Unmarshal(envelope["transactions"], &transactions); err != nil {
		t.Fatal(err)
	}
	found := false
	for i, raw := range transactions {
		var row map[string]json.RawMessage
		if err := json.Unmarshal(raw, &row); err != nil {
			t.Fatal(err)
		}
		var id string
		if err := json.Unmarshal(row["id"], &id); err != nil {
			t.Fatal(err)
		}
		if id != c.transactionID {
			continue
		}
		delete(row, c.field)
		body, err := json.Marshal(row)
		if err != nil {
			t.Fatal(err)
		}
		transactions[i] = json.RawMessage("{" + c.entries + "," + string(body[1:]))
		found = true
	}
	if !found {
		t.Fatal("payment mutation target missing")
	}
	var err error
	envelope["transactions"], err = json.Marshal(transactions)
	if err != nil {
		t.Fatal(err)
	}
	result, err := json.Marshal(envelope)
	if err != nil {
		t.Fatal(err)
	}
	return result
}

func TestBackupSpendingPaymentMoneyKeysRejectBeforeReplacingData(t *testing.T) {
	source := attachmentLifecycleFixture(t)
	rows := seedBackupSpending(t, source)
	backup, err := source.service.CreateBackup(source.user.ID)
	if err != nil {
		t.Fatal(err)
	}
	original, err := json.Marshal(backup)
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range backupPaymentMoneyCases(rows) {
		t.Run(c.name, func(t *testing.T) {
			target := attachmentLifecycleFixture(t)
			createAccountForTest(t, target.repos, target.user.ID, 73)
			relative := filepath.Join(target.userDirectory(), "transactions", "sentinel", "keep.txt")
			content := []byte("synthetic target attachment must remain unchanged")
			writeIntegrityFixture(t, target.uploadPath, relative, content)
			before, err := target.service.CreateBackup(target.user.ID)
			if err != nil {
				t.Fatal(err)
			}
			if err := target.service.RestoreBackup(target.user.ID, writeRawBackupFile(t, backupWithPaymentMoneyKeys(t, original, c))); !errors.Is(err, ErrInvalidBackupFormat) {
				t.Errorf("noncanonical, duplicate or subcent payment money accepted: %v", err)
			}
			after, err := target.service.CreateBackup(target.user.ID)
			if err != nil {
				t.Fatal(err)
			}
			after.ExportedAt = before.ExportedAt
			if !reflect.DeepEqual(before, after) {
				t.Error("invalid money changed target ledger/profile/attachment snapshot")
			}
			got, err := os.ReadFile(filepath.Join(target.uploadPath, relative))
			if err != nil || string(got) != string(content) {
				t.Errorf("invalid money changed target attachment bytes: %q %v", got, err)
			}
			assertNoAttachmentRestoreArtifacts(t, target.uploadPath)
		})
	}
}

func TestBackupSpendingLegacyPaymentMoneyKeysKeepRounding(t *testing.T) {
	source := attachmentLifecycleFixture(t)
	rows := seedBackupSpending(t, source)
	backup, err := source.service.CreateBackup(source.user.ID)
	if err != nil {
		t.Fatal(err)
	}
	for _, version := range []string{"2.1", "2.4", "2.8"} {
		wire := backupSpendingWire(t, backup)
		wire["version"] = version
		delete(wire, "repayment_request_count")
		if version != "2.8" {
			for _, field := range []string{"debt_plans", "debt_operations", "debt_allocations"} {
				delete(wire, field)
			}
		}
		if version == "2.1" {
			wire["attachments"] = nil
		}
		for _, raw := range wire["transactions"].([]any) {
			row := raw.(map[string]any)
			for _, field := range []string{"spending_policy_version", "spending_amount", "principal_spending_mode", "interest_spending_mode"} {
				delete(row, field)
			}
		}
		for _, raw := range wire["reminders"].([]any) {
			delete(raw.(map[string]any), "principal_spending_mode")
		}
		original, err := json.Marshal(wire)
		if err != nil {
			t.Fatal(err)
		}
		for _, c := range backupPaymentMoneyCases(rows) {
			t.Run(version+"/"+c.name, func(t *testing.T) {
				target := attachmentLifecycleFixture(t)
				if err := target.service.RestoreBackup(target.user.ID, writeRawBackupFile(t, backupWithPaymentMoneyKeys(t, original, c))); err != nil {
					t.Fatalf("legacy money compatibility changed: %v", err)
				}
				var got model.Transaction
				if err := target.db.Unscoped().First(&got, "id = ?", c.transactionID).Error; err != nil {
					t.Fatal(err)
				}
				value := got.Amount
				switch c.field {
				case "principal_amount":
					value = got.PrincipalAmount
				case "interest_amount":
					value = got.InterestAmount
				}
				if value != c.want || got.SpendingPolicyVersion != 0 || got.SpendingAmount != nil ||
					got.PrincipalSpendingMode != "" || got.InterestSpendingMode != "" {
					t.Fatalf("legacy amount/policy changed: amount=%v want=%v transaction=%#v", value, c.want, got)
				}
			})
		}
	}
}

func TestBackupSpendingAttachmentsCrossUserRestoreKeepsPolicyAndReplay(t *testing.T) {
	testBackupSpendingAttachmentsCrossUserRestoreKeepsPolicyAndReplay(t, false)
}

func testBackupSpendingAttachmentsCrossUserRestoreKeepsPolicyAndReplay(t *testing.T, withBudgetNet bool) {
	t.Helper()
	for _, scenario := range []struct {
		name                              string
		deleteTransaction, deleteReminder bool
	}{
		{"active", false, false},
		{"reversed_transaction", true, false},
		{"reversed_and_deleted_reminder", true, true},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			source := attachmentLifecycleFixture(t)
			expectedVersion := "2.10"
			if withBudgetNet {
				seedBackup211BudgetRevisions(t, source)
				seedBackup211NetWorthDecisions(t, source)
				expectedVersion = "2.11"
			}
			uploads := NewUploadService(&config.StorageConfig{
				UploadPath: source.uploadPath, MaxFileSize: 1, AllowedTypes: "txt",
			}, source.db)
			source.service.WithUploadService(uploads)
			cash := createAccountForTest(t, source.repos, source.user.ID, 5000)
			debt := createTypedAccountForTest(t, source.repos, source.user.ID, "loan", 2000)
			reminders, _ := repaymentServices(source.repos)
			reminders.WithUploadService(uploads)
			reminder, err := reminders.Create(source.user.ID, CreateReminderRequest{
				Name: "Synthetic payment with attachments", PaymentDay: 15, AccountID: &debt,
				PrincipalSpendingMode: "repayment",
			})
			if err != nil {
				t.Fatal(err)
			}
			request := RecordPaymentRequest{
				Amount: 1020, PrincipalAmount: 1000, InterestAmount: 20, AccountID: &cash,
				IdempotencyKey: "attached-payment", SpendingPolicyVersion: 1,
			}
			if _, err := reminders.RecordPayment(reminder.ID, source.user.ID, request); err != nil {
				t.Fatal(err)
			}
			paymentID := findReminderTransactionID(t, source.repos, source.user.ID, reminder.ID)
			paymentContent := "synthetic payment receipt\n"
			reminderContent := "synthetic reminder agreement\n"
			paymentUpload, err := uploads.Upload(source.user.ID, "transactions", paymentID,
				newUploadFileHeader(t, "payment.txt", paymentContent))
			if err != nil {
				t.Fatal(err)
			}
			reminderUpload, err := uploads.Upload(source.user.ID, "reminders", reminder.ID,
				newUploadFileHeader(t, "agreement.txt", reminderContent))
			if err != nil {
				t.Fatal(err)
			}
			paymentImages, err := json.Marshal([]string{paymentUpload.Path})
			if err != nil {
				t.Fatal(err)
			}
			// Payment metadata is immutable through the edit API. Seed only the
			// retained reference in this temporary fixture to test backup fidelity.
			if err := source.db.Model(&model.Transaction{}).Where("id = ?", paymentID).
				UpdateColumn("images", string(paymentImages)).Error; err != nil {
				t.Fatal(err)
			}
			evidence, err := json.Marshal([]string{reminderUpload.Path})
			if err != nil {
				t.Fatal(err)
			}
			if _, err := reminders.Patch(reminder.ID, source.user.ID, PatchReminderRequest{
				Evidence:              Optional[string]{Set: true, Value: string(evidence)},
				PrincipalSpendingMode: Optional[string]{Set: true, Value: "on_payment"},
			}); err != nil {
				t.Fatal(err)
			}
			if scenario.deleteTransaction {
				txs, _ := backupImportServices(source)
				if err := txs.Delete(paymentID, source.user.ID); err != nil {
					t.Fatal(err)
				}
			}
			if scenario.deleteReminder {
				if err := reminders.Delete(reminder.ID, source.user.ID); err != nil {
					t.Fatal(err)
				}
			}
			var originalPayment model.Transaction
			var originalReminder model.Reminder
			if err := source.db.Unscoped().First(&originalPayment, "id = ?", paymentID).Error; err != nil {
				t.Fatal(err)
			}
			if err := source.db.Unscoped().First(&originalReminder, "id = ?", reminder.ID).Error; err != nil {
				t.Fatal(err)
			}
			backup, err := source.service.CreateBackup(source.user.ID)
			if err != nil || backup.Version != expectedVersion || len(backup.Attachments) != 2 || len(backup.RepaymentRequests) != 1 {
				t.Fatalf("new policy/attachments/claim missing: %#v %v", backup, err)
			}
			target := attachmentLifecycleFixture(t)
			createAccountForTest(t, target.repos, target.user.ID, 73)
			unrelatedRelative := filepath.Join(target.userDirectory(), "transactions", "unrelated", "keep.txt")
			writeIntegrityFixture(t, target.uploadPath, unrelatedRelative, []byte("unrelated owner"))
			unrelatedBefore, err := target.service.CreateBackup(target.user.ID)
			if err != nil {
				t.Fatal(err)
			}
			other := model.User{Username: "attachment-target", PasswordHash: "synthetic"}
			if err := target.db.Create(&other).Error; err != nil {
				t.Fatal(err)
			}
			owner := fmt.Sprint(other.ID)
			obsoleteRelative := filepath.Join(owner, "reminders", "obsolete", "old.txt")
			writeIntegrityFixture(t, target.uploadPath, obsoleteRelative, []byte("replaced target file"))
			for attempt := 0; attempt < 2; attempt++ {
				if err := target.service.RestoreBackup(other.ID, writeBackupFile(t, backup)); err != nil {
					t.Fatalf("restore %d: %v", attempt, err)
				}
			}
			remapped := map[string]string{}
			for _, file := range []struct{ path, content string }{
				{paymentUpload.Path, paymentContent}, {reminderUpload.Path, reminderContent},
			} {
				suffix := strings.TrimPrefix(file.path, source.userDirectory()+"/")
				targetPath := owner + "/" + suffix
				remapped[file.path] = targetPath
				got, err := os.ReadFile(filepath.Join(target.uploadPath, filepath.FromSlash(targetPath)))
				if err != nil || string(got) != file.content {
					t.Fatalf("remapped attachment bytes differ: %q %v", got, err)
				}
				if _, err := os.Stat(filepath.Join(target.uploadPath, filepath.FromSlash(file.path))); !errors.Is(err, os.ErrNotExist) {
					t.Fatalf("attachment copied into original owner's target directory: %v", err)
				}
				unchanged, err := os.ReadFile(uploads.GetFilePath(file.path))
				if err != nil || string(unchanged) != file.content {
					t.Fatalf("restore changed source attachment: %q %v", unchanged, err)
				}
			}
			var restoredPayment model.Transaction
			var restoredReminder model.Reminder
			if err := target.db.Unscoped().First(&restoredPayment, "id = ?", paymentID).Error; err != nil {
				t.Fatal(err)
			}
			if err := target.db.Unscoped().First(&restoredReminder, "id = ?", reminder.ID).Error; err != nil {
				t.Fatal(err)
			}
			originalPayment.UserID = other.ID
			originalPayment.Images = fmt.Sprintf("[%q]", remapped[paymentUpload.Path])
			originalReminder.UserID = other.ID
			originalReminder.Evidence = fmt.Sprintf("[%q]", remapped[reminderUpload.Path])
			if !reflect.DeepEqual(originalPayment, restoredPayment) || !reflect.DeepEqual(originalReminder, restoredReminder) {
				t.Fatalf("policy, ownership, attachment references or tombstones changed:\npayment=%#v\nreminder=%#v", restoredPayment, restoredReminder)
			}
			if restoredPayment.SpendingAmount == nil || *restoredPayment.SpendingAmount != 20 || restoredPayment.Amount != 1020 ||
				restoredPayment.DeletedAt.Valid != scenario.deleteTransaction || restoredReminder.DeletedAt.Valid != scenario.deleteReminder {
				t.Fatal("payment contribution, real amount or tombstone changed")
			}
			beforeReplay, err := target.service.CreateBackup(other.ID)
			if err != nil {
				t.Fatal(err)
			}
			wantClaim := backup.RepaymentRequests[0]
			wantClaim.UserID = other.ID
			if len(beforeReplay.RepaymentRequests) != 1 || !reflect.DeepEqual(wantClaim, beforeReplay.RepaymentRequests[0]) {
				t.Fatal("attachment restore changed the original repayment key/payload hash")
			}
			targetReminders, _ := repaymentServices(target.repos)
			_, replayErr := targetReminders.RecordPayment(reminder.ID, other.ID, request)
			if scenario.deleteReminder {
				if !errors.Is(replayErr, ErrReminderNotFound) {
					t.Fatalf("deleted reminder replay was not rejected: %v", replayErr)
				}
			} else if replayErr != nil {
				t.Fatalf("restored payment replay failed: %v", replayErr)
			}
			afterReplay, err := target.service.CreateBackup(other.ID)
			if err != nil {
				t.Fatal(err)
			}
			afterReplay.ExportedAt = beforeReplay.ExportedAt
			if !reflect.DeepEqual(beforeReplay, afterReplay) {
				t.Fatal("same-key replay changed financial facts or attachment contents")
			}
			unrelatedAfter, err := target.service.CreateBackup(target.user.ID)
			if err != nil {
				t.Fatal(err)
			}
			unrelatedAfter.ExportedAt = unrelatedBefore.ExportedAt
			if !reflect.DeepEqual(unrelatedBefore, unrelatedAfter) {
				t.Fatal("cross-user restore changed unrelated owner's ledger or files")
			}
			if _, err := os.Stat(filepath.Join(target.uploadPath, obsoleteRelative)); !errors.Is(err, os.ErrNotExist) {
				t.Fatalf("authoritative attachment replacement retained obsolete target file: %v", err)
			}
			assertNoAttachmentRestoreArtifacts(t, target.uploadPath)
		})
	}
}
