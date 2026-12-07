package service

import (
	"encoding/json"
	"errors"
	"reflect"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/model"
)

const backupImportCSV = "日期,类型,分类,金额,账户,备注\n2026-06-15,支出,餐饮,25.50,现金,午餐\n"

func backupImportServices(f *backupIntegrityFixture) (*TransactionService, *TransactionImportService) {
	transactions := NewTransactionService(f.repos.Transaction, f.repos.Account, f.repos.Reminder, f.repos.Lending, f.repos.FamilyMember, NewAccountLogService(f.repos.AccountLog, f.repos.Account))
	return transactions, NewTransactionImportService(transactions)
}

func seedBackupImport(t *testing.T, f *backupIntegrityFixture) model.Transaction {
	t.Helper()
	account := model.Account{ID: uuid.NewString(), UserID: f.user.ID, Name: "现金", Type: "cash", InitialBalance: 100, CurrentBalance: 100}
	category := model.Category{ID: uuid.NewString(), UserID: f.user.ID, Name: "餐饮", Type: "expense"}
	for _, row := range []any{&account, &category} {
		if err := f.db.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}
	_, imports := backupImportServices(f)
	preview, err := imports.Preview(f.user.ID, "transactions.csv", strings.NewReader(backupImportCSV))
	if err != nil {
		t.Fatal(err)
	}
	committed, err := imports.Commit(f.user.ID, preview.ID)
	if err != nil || committed.CreatedRows != 1 {
		t.Fatalf("first import = %#v, %v", committed, err)
	}
	var row model.Transaction
	if err := f.db.Where("user_id = ?", f.user.ID).First(&row).Error; err != nil {
		t.Fatal(err)
	}
	if row.ImportFingerprint == nil {
		t.Fatal("real importer did not persist a fingerprint")
	}
	return row
}

// Loss of the fingerprint in either export or restore must permit an unwanted
// second expense here, including when the original transaction was deleted.
func TestBackupImportDedupRealImportRoundTrip(t *testing.T) {
	for _, deleted := range []bool{false, true} {
		for _, remap := range []bool{false, true} {
			name := "active"
			if deleted {
				name = "deleted"
			}
			if remap {
				name += "/other_owner"
			} else {
				name += "/same_owner"
			}
			t.Run(name, func(t *testing.T) {
				source := newBackupIntegrityFixture(t)
				original := seedBackupImport(t, source)
				if deleted {
					transactions, _ := backupImportServices(source)
					if err := transactions.Delete(original.ID, source.user.ID); err != nil {
						t.Fatal(err)
					}
				}
				backup, err := source.service.CreateBackup(source.user.ID)
				if err != nil {
					t.Fatal(err)
				}
				payload, err := json.Marshal(backup)
				if err != nil {
					t.Fatal(err)
				}
				target := source
				if remap {
					target = newBackupIntegrityFixture(t)
					// The same fingerprint may already belong to another user in
					// this DB; the restore target's uniqueness scope is independent.
					seedBackupImport(t, target)
					user := &model.User{Username: "restore-target", PasswordHash: "hash"}
					if err := target.db.Create(user).Error; err != nil {
						t.Fatal(err)
					}
					target.user = user
				}
				if err := target.service.RestoreBackup(target.user.ID, writeRawBackupFile(t, payload)); err != nil {
					t.Fatal(err)
				}
				_, imports := backupImportServices(target)
				preview, err := imports.Preview(target.user.ID, "transactions.csv", strings.NewReader(backupImportCSV))
				if err != nil {
					t.Fatal(err)
				}
				if preview.DuplicateRows != 1 {
					t.Errorf("reimport duplicate rows = %d, want 1", preview.DuplicateRows)
				}
				committed, err := imports.Commit(target.user.ID, preview.ID)
				if err != nil {
					t.Fatal(err)
				}
				if committed.CreatedRows != 0 {
					t.Errorf("reimport created %d rows, want 0", committed.CreatedRows)
				}
				var restored model.Transaction
				if err := target.db.Unscoped().First(&restored, "id = ?", original.ID).Error; err != nil {
					t.Fatal(err)
				}
				if restored.ImportFingerprint == nil || *restored.ImportFingerprint != *original.ImportFingerprint {
					t.Error("original import fingerprint lost or recomputed")
				}
				if restored.UserID != target.user.ID || restored.DeletedAt.Valid != deleted {
					t.Error("owner or tombstone changed")
				}
				var count int64
				if err := target.db.Unscoped().Model(&model.Transaction{}).Where("user_id = ?", target.user.ID).Count(&count).Error; err != nil {
					t.Fatal(err)
				}
				var account model.Account
				if err := target.db.First(&account, "id = ?", original.AccountID).Error; err != nil {
					t.Fatal(err)
				}
				wantBalance := original.Amount.Negate() + 100
				if deleted {
					wantBalance = 100
				}
				if count != 1 || account.CurrentBalance != wantBalance {
					t.Fatalf("reimport mutated history/balance: %d/%v", count, account.CurrentBalance)
				}
			})
		}
	}
}

func TestBackupImportDedupRejectsInvalidEvidenceBeforeMutation(t *testing.T) {
	f := newBackupIntegrityFixture(t)
	original := seedBackupImport(t, f)
	backup, err := f.service.CreateBackup(f.user.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err := finalizeBackupImportDedup(backup); err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(backup)
	if err != nil {
		t.Fatal(err)
	}
	cases := map[string]func(map[string]any, map[string]any){
		"missing":   func(_ map[string]any, row map[string]any) { delete(row, "import_fingerprint") },
		"empty":     func(_ map[string]any, row map[string]any) { row["import_fingerprint"] = "" },
		"short":     func(_ map[string]any, row map[string]any) { row["import_fingerprint"] = "abcd" },
		"long":      func(_ map[string]any, row map[string]any) { row["import_fingerprint"] = strings.Repeat("a", 66) },
		"nonhex":    func(_ map[string]any, row map[string]any) { row["import_fingerprint"] = strings.Repeat("g", 64) },
		"uppercase": func(_ map[string]any, row map[string]any) { row["import_fingerprint"] = strings.Repeat("A", 64) },
		"number":    func(_ map[string]any, row map[string]any) { row["import_fingerprint"] = 123 },
		"duplicate across active and deleted": func(wire map[string]any, row map[string]any) {
			copy := make(map[string]any)
			for k, v := range row {
				copy[k] = v
			}
			copy["id"] = uuid.NewString()
			copy["deleted_at"] = "2026-06-16T00:00:00Z"
			wire["transactions"] = append(wire["transactions"].([]any), copy)
		},
	}
	for name, mutate := range cases {
		t.Run(name, func(t *testing.T) {
			var wire map[string]any
			if err := json.Unmarshal(raw, &wire); err != nil {
				t.Fatal(err)
			}
			mutate(wire, wire["transactions"].([]any)[0].(map[string]any))
			bad, err := json.Marshal(wire)
			if err != nil {
				t.Fatal(err)
			}
			if err := f.service.RestoreBackup(f.user.ID, writeRawBackupFile(t, bad)); !errors.Is(err, ErrInvalidBackupFormat) {
				t.Fatalf("invalid evidence accepted: %v", err)
			}
			var after model.Transaction
			if err := f.db.Unscoped().First(&after, "id = ?", original.ID).Error; err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(after, original) {
				t.Fatal("rejected restore changed the original transaction")
			}
		})
	}
	// Duplicate JSON fields must not silently select the last fingerprint.
	bad := strings.Replace(string(raw), `"import_fingerprint":`, `"import_fingerprint":null,"import_fingerprint":`, 1)
	if err := f.service.RestoreBackup(f.user.ID, writeRawBackupFile(t, []byte(bad))); !errors.Is(err, ErrInvalidBackupFormat) {
		t.Fatalf("duplicate JSON evidence accepted: %v", err)
	}
}

func TestBackupImportDedupLegacyWarningsAndNoInventedFingerprints(t *testing.T) {
	for _, version := range []string{"2.1", "2.2", "2.3", "2.4", "2.5", "2.6", "2.7"} {
		t.Run(version, func(t *testing.T) {
			f := newBackupIntegrityFixture(t)
			original := seedBackupImport(t, f)
			backup, err := f.service.CreateBackup(f.user.ID)
			if err != nil {
				t.Fatal(err)
			}
			backup.Version = version
			if version == "2.1" {
				backup.Attachments = nil
			}
			if version == "2.6" || version == "2.7" {
				backup.Inventory = &inventoryBackupData{Categories: []backupInventoryCategory{}, Items: []backupInventoryItem{}, Batches: []backupInventoryBatch{}, Requests: []backupInventoryRequest{}}
			}
			raw, err := json.Marshal(backup)
			if err != nil {
				t.Fatal(err)
			}
			for _, injected := range []bool{false, true} {
				payload := raw
				if injected {
					var wire map[string]any
					if err := json.Unmarshal(raw, &wire); err != nil {
						t.Fatal(err)
					}
					wire["transactions"].([]any)[0].(map[string]any)["import_fingerprint"] = *original.ImportFingerprint
					payload, err = json.Marshal(wire)
					if err != nil {
						t.Fatal(err)
					}
				}
				var decoded FullBackupData
				if err := json.Unmarshal(payload, &decoded); err != nil {
					t.Fatal(err)
				}
				if len(BackupImportDedupWarnings(&decoded)) == 0 {
					t.Fatal("legacy backup falsely promises import protection")
				}
				if err := f.service.RestoreBackup(f.user.ID, writeRawBackupFile(t, payload)); err != nil {
					t.Fatalf("old %s rejected: %v", version, err)
				}
				var restored model.Transaction
				if err := f.db.First(&restored, "id = ?", original.ID).Error; err != nil {
					t.Fatal(err)
				}
				if restored.ImportFingerprint != nil {
					t.Fatal("legacy restore trusted an undeclared or invented fingerprint")
				}
				// Re-exporting a legacy gap as 2.8 must still warn, and use explicit null.
				if err := finalizeBackupImportDedup(&decoded); err != nil {
					t.Fatal(err)
				}
				modern, err := json.Marshal(&decoded)
				if err != nil {
					t.Fatal(err)
				}
				if !strings.Contains(string(modern), `"import_fingerprint":null`) || len(BackupImportDedupWarnings(&decoded)) == 0 {
					t.Fatal("legacy gap disappeared during upgrade")
				}
				if err := f.service.RestoreBackup(f.user.ID, writeRawBackupFile(t, modern)); err != nil {
					t.Fatalf("2.8 explicit null fingerprint rejected: %v", err)
				}
			}
		})
	}
}

func TestBackupImportDedupAbsentInventoryPreservesTarget(t *testing.T) {
	f := newBackupIntegrityFixture(t)
	seedBackupImport(t, f)
	backup, err := f.service.CreateBackup(f.user.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err := finalizeBackupImportDedup(backup); err != nil {
		t.Fatal(err)
	}
	if backup.Inventory != nil {
		t.Fatal("unused inventory became authoritative")
	}
	if len(BackupImportDedupWarnings(backup)) != 0 {
		t.Fatal("complete import evidence warned as missing")
	}
	raw, err := json.Marshal(backup)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), "inventory_initialized") {
		t.Fatal("unused inventory exported as an empty snapshot")
	}
	inventory := NewInventoryService(f.db)
	inventorySeedItem(t, inventory, f.user.ID)
	before, err := inventory.List(f.user.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err := f.service.RestoreBackup(f.user.ID, writeRawBackupFile(t, raw)); err != nil {
		t.Fatal(err)
	}
	after, err := inventory.List(f.user.ID)
	if err != nil || !reflect.DeepEqual(before, after) {
		t.Fatalf("absent inventory cleared target: %v", err)
	}
}
