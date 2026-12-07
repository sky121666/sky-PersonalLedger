package service

import (
	"encoding/hex"
	"encoding/json"
	"fmt"

	"github.com/sky/personal-ledger/internal/model"
)

type backupImportFingerprint struct {
	value   *string
	present bool
}

func (f backupImportFingerprint) MarshalJSON() ([]byte, error) { return json.Marshal(f.value) }
func (f *backupImportFingerprint) UnmarshalJSON(data []byte) error {
	if f.present {
		return invalidBackupJSON(fmt.Errorf("duplicate import_fingerprint field"))
	}
	if err := json.Unmarshal(data, &f.value); err != nil {
		return err
	}
	f.present = true
	return nil
}

type backupImportTransaction struct {
	backupTransaction
	ImportFingerprint backupImportFingerprint `json:"import_fingerprint"`
}

func encodeBackupImportTransaction(row model.Transaction) backupImportTransaction {
	return backupImportTransaction{backupTransaction: encodeBackupTransaction(row), ImportFingerprint: backupImportFingerprint{value: row.ImportFingerprint, present: true}}
}

// finalizeBackupImportDedup must run after debt/inventory capture and before
// serialization/size validation in createBackupSnapshot. It makes no DB writes
// and never derives missing evidence from transaction contents or a new owner.
func finalizeBackupImportDedup(b *FullBackupData) error {
	if err := validateBackupImportFingerprints(b); err != nil {
		return err
	}
	b.Version = importDedupBackupVersion
	for _, request := range b.RepaymentRequests {
		if request.Operation == "template_apply" || request.Operation == "lending_create" || request.Operation == "account_create" {
			b.Version = creationIntentBackupVersion
			break
		}
	}
	if hasBackupSpendingData(b) {
		b.Version = spendingBackupVersion
	}
	if hasBackup211Facts(b) {
		b.Version = budgetNetBackupVersion
	}
	if err := validateBackup211Facts(b); err != nil {
		return err
	}
	return validateBackupSpending(b)
}

func validateBackupImportFingerprints(b *FullBackupData) error {
	seen := make(map[string]bool)
	for i, row := range b.Transactions {
		if row.ImportFingerprint == nil {
			continue
		}
		fingerprint := *row.ImportFingerprint
		decoded, err := hex.DecodeString(fingerprint)
		if err != nil || len(decoded) != 32 || hex.EncodeToString(decoded) != fingerprint {
			return invalidBackupJSON(fmt.Errorf("transactions[%d] has an invalid import_fingerprint", i))
		}
		// All records restore into one target owner. Even tombstones participate
		// in unique(user_id, fingerprint), so duplicates cannot be normalized away.
		if seen[fingerprint] {
			return invalidBackupJSON(fmt.Errorf("transactions[%d] has a duplicate import_fingerprint", i))
		}
		seen[fingerprint] = true
	}
	return nil
}

// BackupImportDedupWarnings is for a successfully decoded/validated backup.
// Old versions never promise protection, even if their JSON contained an
// unrecognized import_fingerprint. A 2.8 re-export can still have inherited gaps.
func BackupImportDedupWarnings(b *FullBackupData) []string {
	if b == nil {
		return nil
	}
	if !hasBackupImportEvidence(b.Version) {
		return []string{"此备份使用旧格式，未保存可验证的导入去重依据；恢复后再次导入相同文件可能产生重复流水，系统不会推算或重建缺失指纹。"}
	}
	missing := 0
	for _, row := range b.Transactions {
		if row.Source == "import" && row.ImportFingerprint == nil {
			missing++
		}
	}
	if missing > 0 {
		return []string{fmt.Sprintf("此备份有 %d 条导入流水缺少原始去重指纹；恢复后再次导入对应文件可能产生重复流水，系统不会推算或重建缺失指纹。", missing)}
	}
	return nil
}
