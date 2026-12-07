package service

import (
	"encoding/json"
	"errors"
	"testing"

	"github.com/sky/personal-ledger/internal/model"
)

func TestAccountCreationBackupExportAndRestoreRetry(t *testing.T) {
	_, r, owner := newTransactionTestService(t)
	req := accountCreationRequest(t, "backup-account-intent")
	first, err := NewAccountService(r.Account).Create(owner, req)
	if err != nil {
		t.Fatal(err)
	}
	backup, err := manualBackupService(r).CreateBackup(owner)
	if err != nil {
		t.Fatal(err)
	}
	if backup.Version != creationIntentBackupVersion || len(backup.RepaymentRequests) != 1 ||
		backup.RepaymentRequests[0].Operation != "account_create" {
		t.Fatalf("backup lost account creation contract: version=%s requests=%v", backup.Version, backup.RepaymentRequests)
	}
	_, target, _ := newTransactionTestService(t)
	other := &model.User{Username: "account-restore-owner", PasswordHash: "synthetic"}
	if err := target.User.Create(other); err != nil {
		t.Fatal(err)
	}
	if err := manualBackupService(target).RestoreBackup(other.ID, writeBackupFile(t, backup)); err != nil {
		t.Fatal(err)
	}
	replayed, err := NewAccountService(target.Account).Create(other.ID, req)
	if err != nil || replayed.ID != first.ID || replayed.UserID != other.ID || replayed.CurrentBalance != 125 {
		t.Fatalf("restored account retry = %v err=%v", replayed, err)
	}
	assertAccountCreationCounts(t, target, other.ID, 1, 1, 1)
	req.InitialBalance = 200
	if _, err := NewAccountService(target.Account).Create(other.ID, req); !errors.Is(err, ErrTransactionIdempotencyConflict) {
		t.Fatalf("restored payload conflict = %v", err)
	}
}

func TestAccountCreationBackupRejectsMissingOrAmbiguousIntent(t *testing.T) {
	_, r, owner := newTransactionTestService(t)
	for _, key := range []string{"backup-one", "backup-two"} {
		if _, err := NewAccountService(r.Account).Create(owner, accountCreationRequest(t, key)); err != nil {
			t.Fatal(err)
		}
	}
	backup, err := manualBackupService(r).CreateBackup(owner)
	if err != nil {
		t.Fatal(err)
	}
	for _, state := range []string{"missing", "null", "empty", "duplicate-key", "missing-target", "legacy-version"} {
		t.Run(state, func(t *testing.T) {
			raw, err := json.Marshal(backup)
			if err != nil {
				t.Fatal(err)
			}
			var decoded FullBackupData
			if err := json.Unmarshal(raw, &decoded); err != nil {
				t.Fatal(err)
			}
			switch state {
			case "duplicate-key":
				decoded.RepaymentRequests[1].KeyHash = decoded.RepaymentRequests[0].KeyHash
			case "missing-target":
				decoded.RepaymentRequests[0].TargetID = "missing-account"
			case "legacy-version":
				decoded.Version = importDedupBackupVersion
			}
			raw, err = json.Marshal(&decoded)
			if err != nil {
				t.Fatal(err)
			}
			var fields map[string]json.RawMessage
			if err := json.Unmarshal(raw, &fields); err != nil {
				t.Fatal(err)
			}
			switch state {
			case "missing":
				delete(fields, "repayment_requests")
			case "null":
				fields["repayment_requests"] = json.RawMessage("null")
			case "empty":
				fields["repayment_requests"] = json.RawMessage("[]")
			}
			raw, err = json.Marshal(fields)
			if err != nil {
				t.Fatal(err)
			}
			_, target, targetOwner := newTransactionTestService(t)
			sentinel := createAccountForTest(t, target, targetOwner, 73)
			if err := manualBackupService(target).RestoreBackup(targetOwner, writeRawBackupFile(t, raw)); !errors.Is(err, ErrInvalidBackupFormat) {
				t.Fatalf("unsafe backup restore = %v", err)
			}
			preserved, err := target.Account.GetByID(sentinel)
			if err != nil || preserved.CurrentBalance != 73 {
				t.Fatalf("invalid restore changed target: %v %v", preserved, err)
			}
		})
	}
}

func TestAccountCreationBackupRetainsDeletedResultProtection(t *testing.T) {
	_, r, owner := newTransactionTestService(t)
	req := accountCreationRequest(t, "deleted-backup-account")
	req.InitialBalance = 0
	s := NewAccountService(r.Account)
	created, err := s.Create(owner, req)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.Delete(created.ID, owner); err != nil {
		t.Fatal(err)
	}
	backup, err := manualBackupService(r).CreateBackup(owner)
	if err != nil {
		t.Fatal(err)
	}
	_, target, targetOwner := newTransactionTestService(t)
	if err := manualBackupService(target).RestoreBackup(targetOwner, writeBackupFile(t, backup)); err != nil {
		t.Fatal(err)
	}
	if _, err := NewAccountService(target.Account).Create(targetOwner, req); !errors.Is(err, ErrCreationRequestUnavailable) {
		t.Fatalf("deleted result restored and recreated: %v", err)
	}
	assertAccountCreationCounts(t, target, targetOwner, 0, 0, 1)
}
