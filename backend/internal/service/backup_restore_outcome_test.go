package service

import (
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/model"
	"gorm.io/driver/mysql"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
)

func TestRestorePreflightRecoveryDoesNotClaimCommit(t *testing.T) {
	f := newBackupIntegrityFixture(t)
	markAttachmentRecoveryPending(f.user.ID)
	defer clearAttachmentRecoveryPending(f.user.ID)
	b := &FullBackupData{Version: "2.3", Attachments: []BackupAttachment{}, Accounts: []model.Account{{ID: uuid.NewString(), Name: "Unapplied", Type: "cash"}}}
	err := f.service.RestoreBackup(f.user.ID, writeBackupFile(t, b))
	var outcome interface{ RestoreState() string }
	if !errors.As(err, &outcome) || outcome.RestoreState() != "not_committed" {
		t.Fatalf("preflight failure must explicitly report not_committed, got %v", err)
	}
	var count int64
	if e := f.db.Model(&model.Account{}).Where("name = ?", "Unapplied").Count(&count).Error; e != nil || count != 0 {
		t.Fatalf("preflight changed ledger: count=%d err=%v", count, e)
	}
}

func TestRestoreOperationReconcilesCommitErrorWithoutAttachments(t *testing.T) {
	f := newBackupIntegrityFixture(t)
	id, accountID := uuid.NewString(), uuid.NewString()
	b := &FullBackupData{Version: "2.3", Accounts: []model.Account{{ID: accountID, Name: "Committed", Type: "cash"}}}
	f.service.dbTransaction = func(fn func(*gorm.DB) error) error {
		if err := f.db.Transaction(fn); err != nil {
			return err
		}
		return errors.New("lost commit acknowledgement")
	}
	result, err := f.service.RestoreBackupOperation(f.user.ID, writeBackupFile(t, b), id, nil)
	if err != nil || result.State != "completed" {
		t.Fatalf("durable commit was not reconciled: %#v err=%v", result, err)
	}
	if len(result.Warnings) == 0 {
		t.Fatal("old backup warning missing")
	}
	status, err := f.service.RestoreStatus(f.user.ID, id)
	if err != nil || status.State != "completed" {
		t.Fatalf("status=%#v err=%v", status, err)
	}
	other, err := f.service.RestoreStatus(f.user.ID+1, id)
	if err != nil || other.State != "unknown" || len(other.Warnings) > 0 {
		t.Fatalf("cross-user state leak: %#v %v", other, err)
	}
}

func TestRestoreOperationRollbackAndPayloadConflict(t *testing.T) {
	f := newBackupIntegrityFixture(t)
	id := uuid.NewString()
	b := &FullBackupData{Version: "2.3", Accounts: []model.Account{{ID: uuid.NewString(), Name: "Rollback", Type: "cash"}}}
	f.service.dbTransaction = func(fn func(*gorm.DB) error) error {
		return f.db.Transaction(func(tx *gorm.DB) error {
			if err := fn(tx); err != nil {
				return err
			}
			return errors.New("rollback")
		})
	}
	result, err := f.service.RestoreBackupOperation(f.user.ID, writeBackupFile(t, b), id, nil)
	if err == nil || result.State != "not_committed" {
		t.Fatalf("rollback=%#v %v", result, err)
	}
	var count int64
	f.db.Model(&model.Account{}).Where("name = ?", "Rollback").Count(&count)
	if count != 0 {
		t.Fatal("rollback changed ledger")
	}
	b.Accounts[0].Name = "Different file"
	_, err = f.service.RestoreBackupOperation(f.user.ID, writeBackupFile(t, b), id, nil)
	if !errors.Is(err, ErrRestoreOperationConflict) {
		t.Fatalf("changed payload allowed: %v", err)
	}
}

func TestRestoreOperationPendingAttachmentRecoversWithoutReplayingLedger(t *testing.T) {
	f := newBackupIntegrityFixture(t)
	defer clearAttachmentRecoveryPending(f.user.ID)
	id := uuid.NewString()
	b := &FullBackupData{Version: "2.3", Attachments: []BackupAttachment{}}
	f.service.attachmentCommit = func(*attachmentRestorePlan) error { return ErrAttachmentRecoveryPending }
	f.service.attachmentRetry = func(*attachmentRestorePlan) error { return ErrAttachmentRecoveryPending }
	result, err := f.service.RestoreBackupOperation(f.user.ID, writeBackupFile(t, b), id, nil)
	if err == nil || result.State != "committed_pending" {
		t.Fatalf("pending=%#v %v", result, err)
	}
	f.service.attachmentCommit = func(p *attachmentRestorePlan) error { return p.commit() }
	if err := f.service.RecoverAttachmentRestores(); err != nil {
		t.Fatal(err)
	}
	if err := f.db.Create(&model.Account{ID: uuid.NewString(), UserID: f.user.ID, Name: "After recovery", Type: "cash"}).Error; err != nil {
		t.Fatal(err)
	}
	result, err = f.service.RestoreBackupOperation(f.user.ID, writeBackupFile(t, b), id, nil)
	if err != nil || result.State != "completed" {
		t.Fatalf("reconciled=%#v %v", result, err)
	}
	var count int64
	f.db.Model(&model.Account{}).Where("name = ?", "After recovery").Count(&count)
	if count != 1 {
		t.Fatal("repeat replaced later changes")
	}
}

func TestRestoreOperationUnknownCanBeCheckedAfterDatabaseRecovers(t *testing.T) {
	f := newBackupIntegrityFixture(t)
	id := uuid.NewString()
	b := &FullBackupData{Version: "2.3"}
	callback := "test:restore-status-unavailable"
	f.service.dbTransaction = func(fn func(*gorm.DB) error) error {
		if err := f.db.Transaction(fn); err != nil {
			return err
		}
		if err := f.db.Callback().Query().Before("gorm:query").Register(callback, func(tx *gorm.DB) { tx.AddError(fmt.Errorf("read unavailable")) }); err != nil {
			t.Fatal(err)
		}
		return errors.New("commit acknowledgement lost")
	}
	result, err := f.service.RestoreBackupOperation(f.user.ID, writeBackupFile(t, b), id, nil)
	if err == nil || result.State != "unknown" {
		t.Fatalf("uncertain=%#v %v", result, err)
	}
	if err := f.db.Callback().Query().Remove(callback); err != nil {
		t.Fatal(err)
	}
	result, err = f.service.RestoreStatus(f.user.ID, id)
	if err != nil || result.State != "completed" {
		t.Fatalf("later verification=%#v %v", result, err)
	}
}

func TestRestoreActivationFailureReportsCommittedPending(t *testing.T) {
	f := newBackupIntegrityFixture(t)
	defer clearAttachmentRecoveryPending(f.user.ID)
	f.service.attachmentCommit = func(*attachmentRestorePlan) error { return ErrAttachmentRecoveryPending }
	f.service.attachmentRetry = func(*attachmentRestorePlan) error { return ErrAttachmentRecoveryPending }
	id := uuid.NewString()
	b := &FullBackupData{Version: "2.3", Attachments: []BackupAttachment{}, Accounts: []model.Account{{ID: id, Name: "Applied", Type: "cash"}}}
	err := f.service.RestoreBackup(f.user.ID, writeBackupFile(t, b))
	var outcome interface{ RestoreState() string }
	if !errors.As(err, &outcome) || outcome.RestoreState() != "committed_pending" {
		t.Fatalf("activation failure must report committed_pending, got %v", err)
	}
	var count int64
	if e := f.db.Model(&model.Account{}).Where("id = ?", id).Count(&count).Error; e != nil || count != 1 {
		t.Fatalf("committed ledger lost: count=%d err=%v", count, e)
	}
}

func TestRestoreOperationVisibleGenerationIsNotDurableCompletion(t *testing.T) {
	f := newBackupIntegrityFixture(t)
	defer clearAttachmentRecoveryPending(f.user.ID)
	f.service.attachmentCommit = func(p *attachmentRestorePlan) error {
		if err := p.commit(); err != nil {
			return err
		}
		return fmt.Errorf("%w: simulated failure after rename", ErrAttachmentRecoveryPending)
	}
	f.service.attachmentRetry = func(*attachmentRestorePlan) error { return ErrAttachmentRecoveryPending }
	id := uuid.NewString()
	b := &FullBackupData{Version: "2.3", Attachments: []BackupAttachment{}}
	r, err := f.service.RestoreBackupOperation(f.user.ID, writeBackupFile(t, b), id, nil)
	if err == nil || r.State != "committed_pending" {
		t.Fatalf("visible token was mistaken for durable completion: %#v %v", r, err)
	}
	var before, after model.SystemSetting
	f.db.Where("key = ?", restoreOperationKey(f.user.ID, id)).First(&before)
	r, err = f.service.RestoreStatus(f.user.ID, id)
	f.db.Where("key = ?", restoreOperationKey(f.user.ID, id)).First(&after)
	if err != nil || r.State != "committed_pending" || before.Value != after.Value || !before.UpdatedAt.Equal(after.UpdatedAt) {
		t.Fatalf("status GET wrote or misreported result: %#v %v", r, err)
	}
}

func TestRestoreOperationReadErrorDoesNotDenyEarlierCommit(t *testing.T) {
	f := newBackupIntegrityFixture(t)
	id := uuid.NewString()
	b := &FullBackupData{Version: "2.3"}
	if _, err := f.service.RestoreBackupOperation(f.user.ID, writeBackupFile(t, b), id, nil); err != nil {
		t.Fatal(err)
	}
	r, err := f.service.RestoreBackupOperation(f.user.ID, nil, id, nil)
	if err == nil || r.State != "completed" {
		t.Fatalf("invalid retry file erased known commit: %#v %v", r, err)
	}
}

func TestRestoreOperationWorksWithExistingKeyLengthConstraint(t *testing.T) {
	f := newBackupIntegrityFixture(t)
	// SQLite doesn't enforce varchar(50); emulate the existing PostgreSQL/MySQL
	// schema constraint rather than blessing an SQLite-only successful write.
	if err := f.db.Exec(`CREATE TRIGGER restore_key_length BEFORE INSERT ON system_settings WHEN length(NEW.key) > 50 BEGIN SELECT RAISE(ABORT, 'key too long'); END`).Error; err != nil {
		t.Fatal(err)
	}
	b := &FullBackupData{Version: "2.3"}
	r, err := f.service.RestoreBackupOperation(f.user.ID, writeBackupFile(t, b), uuid.NewString(), nil)
	if err != nil || r.State != "completed" {
		t.Fatalf("existing key constraint rejects restore: %#v %v", r, err)
	}
}

func TestRestoreCompletionPersistenceFailureBlocksNextRestoreUntilRecovery(t *testing.T) {
	f := newBackupIntegrityFixture(t)
	defer clearAttachmentRecoveryPending(f.user.ID)
	id := uuid.NewString()
	b := &FullBackupData{Version: "2.3", Attachments: []BackupAttachment{}}
	callback := "test:completion-write-failure"
	if err := f.db.Callback().Create().Before("gorm:create").Register(callback, func(tx *gorm.DB) {
		row, ok := tx.Statement.Dest.(*model.SystemSetting)
		if !ok || row.Key != restoreOperationKey(f.user.ID, id) {
			return
		}
		var op restoreOperation
		if json.Unmarshal([]byte(row.Value), &op) == nil && op.Completed {
			tx.AddError(errors.New("completion write failed"))
		}
	}); err != nil {
		t.Fatal(err)
	}
	r, err := f.service.RestoreBackupOperation(f.user.ID, writeBackupFile(t, b), id, nil)
	if err == nil || r.State != "committed_pending" || AttachmentStorageAvailable(f.user.ID) {
		t.Fatalf("completion evidence not protected: %#v %v", r, err)
	}
	if err := f.db.Callback().Create().Remove(callback); err != nil {
		t.Fatal(err)
	}
	if err := f.service.RecoverAttachmentRestores(); err != nil {
		t.Fatal(err)
	}
	if _, err := f.service.RestoreBackupOperation(f.user.ID, writeBackupFile(t, b), uuid.NewString(), nil); err != nil {
		t.Fatal(err)
	}
	r, err = f.service.RestoreStatus(f.user.ID, id)
	if err != nil || r.State != "completed" {
		t.Fatalf("later generation erased completion: %#v %v", r, err)
	}
}

func TestRestoreCompletionLostAcknowledgementReconcilesAttachmentGate(t *testing.T) {
	for _, scenario := range []struct {
		name                              string
		duringRecovery, failFirstReadback bool
	}{
		{name: "normal_finalize"},
		{name: "startup_recovery", duringRecovery: true},
		{name: "normal_finalize_first_readback_unavailable", failFirstReadback: true},
	} {
		t.Run(scenario.name, func(t *testing.T) {
			f := newBackupIntegrityFixture(t)
			defer clearAttachmentRecoveryPending(f.user.ID)
			id := uuid.NewString()
			b := &FullBackupData{Version: "2.3", Attachments: []BackupAttachment{}}
			if scenario.duringRecovery {
				f.service.attachmentCommit = func(*attachmentRestorePlan) error { return ErrAttachmentRecoveryPending }
				f.service.attachmentRetry = func(*attachmentRestorePlan) error { return ErrAttachmentRecoveryPending }
				r, err := f.service.RestoreBackupOperation(f.user.ID, writeBackupFile(t, b), id, nil)
				if err == nil || r.State != "committed_pending" {
					t.Fatalf("prepare pending restore: %#v %v", r, err)
				}
				f.service.attachmentCommit = func(p *attachmentRestorePlan) error { return p.commit() }
			}
			injected := 0
			readFailures := 0
			if scenario.failFirstReadback {
				queryCallback := "test:completion-first-readback-failure"
				if err := f.db.Callback().Query().Before("gorm:query").Register(queryCallback, func(tx *gorm.DB) {
					if injected == 1 && readFailures == 0 && tx.Statement.Table == "system_settings" {
						readFailures++
						tx.AddError(errors.New("first completion readback unavailable"))
					}
				}); err != nil {
					t.Fatal(err)
				}
				t.Cleanup(func() { _ = f.db.Callback().Query().Remove(queryCallback) })
			}
			callback := "test:completion-ack-lost-after-commit"
			if err := f.db.Callback().Create().After("gorm:commit_or_rollback_transaction").Register(callback, func(tx *gorm.DB) {
				row, ok := tx.Statement.Dest.(*model.SystemSetting)
				if !ok || row.Key != restoreOperationKey(f.user.ID, id) || tx.Error != nil || injected != 0 {
					return
				}
				var written restoreOperation
				if json.Unmarshal([]byte(row.Value), &written) != nil || !written.Completed {
					return
				}
				// Independently read the real database AFTER GORM committed. Only
				// the acknowledgement fails; the completed evidence must be durable.
				var stored model.SystemSetting
				if err := f.db.Where(&model.SystemSetting{Key: row.Key}).First(&stored).Error; err != nil {
					t.Fatal(err)
				}
				var durable restoreOperation
				if err := json.Unmarshal([]byte(stored.Value), &durable); err != nil || !durable.Committed || !durable.Completed {
					t.Fatalf("fault was not injected after a real commit: %#v %v", durable, err)
				}
				injected++
				tx.AddError(errors.New("completion acknowledgement lost after durable commit"))
			}); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = f.db.Callback().Create().Remove(callback) })
			if scenario.duringRecovery {
				if err := f.service.RecoverAttachmentRestores(); err != nil {
					t.Errorf("durable completion recovery returned error: %v", err)
				}
			} else {
				r, err := f.service.RestoreBackupOperation(f.user.ID, writeBackupFile(t, b), id, nil)
				if err != nil || r.State != "completed" {
					t.Errorf("durable completion result: %#v %v", r, err)
				}
			}
			if injected != 1 {
				t.Fatalf("completion acknowledgement fault count = %d, want 1", injected)
			}
			if scenario.failFirstReadback && readFailures != 1 {
				t.Fatal("first readback fault was not exercised")
			}
			if !AttachmentStorageAvailable(f.user.ID) {
				t.Error("durable completion left attachment access blocked")
			}
			if _, err := f.service.CreateBackup(f.user.ID); err != nil {
				t.Errorf("completed restore still blocks backup: %v", err)
			}
			if _, err := f.service.RestoreBackupOperation(f.user.ID, writeBackupFile(t, b), uuid.NewString(), nil); err != nil {
				t.Errorf("completed restore still blocks next generation: %v", err)
			}
			r, err := f.service.RestoreStatus(f.user.ID, id)
			if err != nil || r.State != "completed" {
				t.Errorf("old completion lost after next generation: %#v %v", r, err)
			}
		})
	}
}

func TestCompletedRestoreReadAndReplayDoNotUnlockNewerPendingGeneration(t *testing.T) {
	f := newBackupIntegrityFixture(t)
	defer clearAttachmentRecoveryPending(f.user.ID)
	id := uuid.NewString()
	b := &FullBackupData{Version: "2.3", Attachments: []BackupAttachment{}}
	if _, err := f.service.RestoreBackupOperation(f.user.ID, writeBackupFile(t, b), id, nil); err != nil {
		t.Fatal(err)
	}
	f.service.attachmentCommit = func(*attachmentRestorePlan) error { return ErrAttachmentRecoveryPending }
	f.service.attachmentRetry = func(*attachmentRestorePlan) error { return ErrAttachmentRecoveryPending }
	r, err := f.service.RestoreBackupOperation(f.user.ID, writeBackupFile(t, b), uuid.NewString(), nil)
	if err == nil || r.State != "committed_pending" {
		t.Fatalf("prepare later pending generation: %#v %v", r, err)
	}
	for _, read := range []func() (RestoreResult, error){
		func() (RestoreResult, error) { return f.service.RestoreStatus(f.user.ID, id) },
		func() (RestoreResult, error) {
			return f.service.RestoreBackupOperation(f.user.ID, writeBackupFile(t, b), id, nil)
		},
		func() (RestoreResult, error) { return f.service.RejectRestoreOperation(f.user.ID, id) },
	} {
		r, err = read()
		if err != nil || r.State != "completed" || AttachmentStorageAvailable(f.user.ID) {
			t.Fatalf("old operation unlocked later pending files: %#v %v", r, err)
		}
	}
	other := model.User{Username: "other-completed-owner", PasswordHash: "hash"}
	if err := f.db.Create(&other).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := f.service.RestoreBackupOperation(other.ID, writeBackupFile(t, &FullBackupData{Version: "2.3"}), uuid.NewString(), nil); err != nil {
		t.Fatal(err)
	}
	if AttachmentStorageAvailable(f.user.ID) {
		t.Fatal("another owner's successful restore unlocked pending attachments")
	}
}

func TestRestoreQueriesQuoteKeyForServerDialects(t *testing.T) {
	f := newBackupIntegrityFixture(t)
	conn, err := f.db.DB()
	if err != nil {
		t.Fatal(err)
	}
	// Use only a temporary SQLite connection pool. DryRun + no ping/version
	// probing means these real dialects generate SQL without any server access.
	dialects := []struct {
		name          string
		dialector     gorm.Dialector
		quote         string
		first, second string
	}{
		{"mysql", mysql.New(mysql.Config{Conn: conn, SkipInitializeWithVersion: true}), "`", "?", "?"},
		{"postgres", postgres.New(postgres.Config{Conn: conn}), `"`, "$1", "$2"},
	}
	const id = "00000000-0000-4000-8000-000000000001"
	for _, dialect := range dialects {
		t.Run(dialect.name, func(t *testing.T) {
			db, err := gorm.Open(dialect.dialector, &gorm.Config{DryRun: true, DisableAutomaticPing: true, SkipDefaultTransaction: true})
			if err != nil {
				t.Fatal(err)
			}
			var generated string
			var variables []any
			if err := db.Callback().Query().After("gorm:query").Register("test:capture-restore-query", func(tx *gorm.DB) {
				generated = tx.Statement.SQL.String()
				variables = append([]any(nil), tx.Statement.Vars...)
			}); err != nil {
				t.Fatal(err)
			}
			s := &BackupService{db: db}
			key := dialect.quote + "key" + dialect.quote
			cases := []struct {
				name     string
				run      func()
				fragment string
				values   []any
			}{
				{"operation_lookup", func() { _, _ = s.readRestoreOperation(7, id) }, "WHERE " + key + " = " + dialect.first, []any{"br:7:00000000000040008000000000000001"}},
				{"completion_scan", func() { _ = s.completeRestoreGeneration(7, "generation") }, "WHERE " + key + " LIKE " + dialect.first, []any{"br:7:%"}},
				{"attachment_commit_lookup", func() { _, _ = s.attachmentRestoreMarkerCommitted(&attachmentRestorePlan{userID: 7}) }, "WHERE " + key + " = " + dialect.first, []any{"attachment_restore:7"}},
				{"startup_scan", func() { _ = s.RecoverAttachmentRestores() }, "WHERE " + key + " >= " + dialect.first + " AND " + key + " < " + dialect.second + " ORDER BY " + key, []any{"attachment_restore:", "attachment_restore;"}},
			}
			for _, tc := range cases {
				t.Run(tc.name, func(t *testing.T) {
					generated, variables = "", nil
					tc.run()
					t.Logf("SQL: %s; vars: %v", generated, variables)
					if !strings.Contains(generated, tc.fragment) {
						t.Errorf("query does not quote the reserved key column: %s; want %s", generated, tc.fragment)
					}
					if len(variables) < len(tc.values) || !reflect.DeepEqual(variables[:len(tc.values)], tc.values) {
						t.Errorf("owner/range binding changed: %v, want prefix %v", variables, tc.values)
					}
				})
			}
		})
	}
}

func TestRejectRestoreOperationPreventsLateReplacement(t *testing.T) {
	f := newBackupIntegrityFixture(t)
	id := uuid.NewString()
	current := model.Account{ID: uuid.NewString(), UserID: f.user.ID, Name: "Keep current ledger", Type: "cash", CurrentBalance: 45}
	if err := f.db.Create(&current).Error; err != nil {
		t.Fatal(err)
	}
	r, err := f.service.RejectRestoreOperation(f.user.ID, id)
	if err != nil || r.OperationID != id || r.State != "not_committed" {
		t.Fatalf("rejection result: %#v %v", r, err)
	}
	b := &FullBackupData{Version: "2.3", Accounts: []model.Account{{ID: uuid.NewString(), Name: "Late replacement", Type: "cash"}}}
	if _, err := f.service.RestoreBackupOperation(f.user.ID, writeBackupFile(t, b), id, nil); !errors.Is(err, ErrRestoreOperationConflict) {
		t.Fatalf("late same-ID restore accepted: %v", err)
	}
	var after model.Account
	if err := f.db.First(&after, "id = ?", current.ID).Error; err != nil || after.CurrentBalance != 45 {
		t.Fatalf("rejected request replaced current ledger: %#v %v", after, err)
	}
	var count int64
	if err := f.db.Model(&model.Account{}).Where("name = ?", "Late replacement").Count(&count).Error; err != nil || count != 0 {
		t.Fatalf("late backup applied: count=%d err=%v", count, err)
	}
	r, err = f.service.RestoreStatus(f.user.ID, id)
	if err != nil || r.State != "not_committed" {
		t.Fatalf("rejection not persisted: %#v %v", r, err)
	}
}

func TestRestoreFileRejectionReservesOperationAgainstLateReplacement(t *testing.T) {
	for _, oversized := range []bool{false, true} {
		t.Run(fmt.Sprintf("oversized_%t", oversized), func(t *testing.T) {
			f := newBackupIntegrityFixture(t)
			id := uuid.NewString()
			current := model.Account{ID: uuid.NewString(), UserID: f.user.ID, Name: "Keep rejected ledger", Type: "cash", CurrentBalance: 45}
			if err := f.db.Create(&current).Error; err != nil {
				t.Fatal(err)
			}
			b := &FullBackupData{Version: "2.3", Accounts: []model.Account{{ID: uuid.NewString(), Name: "Late file retry", Type: "cash"}}}
			file := writeBackupFile(t, b)
			if oversized {
				file.Size = f.service.MaxRestoreBytes() + 1
			} else {
				file = nil
			}
			r, err := f.service.RestoreBackupOperation(f.user.ID, file, id, nil)
			if err == nil || r.State != "not_committed" {
				t.Fatalf("file rejection result: %#v %v", r, err)
			}
			if _, err := f.service.RestoreBackupOperation(f.user.ID, writeBackupFile(t, b), id, nil); !errors.Is(err, ErrRestoreOperationConflict) {
				t.Errorf("late same-ID file retry was executed: %v", err)
			}
			var after model.Account
			if err := f.db.First(&after, "id = ?", current.ID).Error; err != nil || after.CurrentBalance != 45 {
				t.Errorf("file rejection did not protect ledger: %#v %v", after, err)
			}
			r, err = f.service.RestoreStatus(f.user.ID, id)
			if err != nil || r.State != "not_committed" {
				t.Errorf("file rejection did not reserve ID: %#v %v", r, err)
			}
		})
	}
}

func TestRestoreOperationReservationFailureDoesNotClaimNotCommitted(t *testing.T) {
	f := newBackupIntegrityFixture(t)
	id := uuid.NewString()
	callback := "test:operation-reservation-failure"
	if err := f.db.Callback().Create().Before("gorm:create").Register(callback, func(tx *gorm.DB) {
		if row, ok := tx.Statement.Dest.(*model.SystemSetting); ok && row.Key == restoreOperationKey(f.user.ID, id) {
			tx.AddError(errors.New("operation reservation unavailable"))
		}
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = f.db.Callback().Create().Remove(callback) })
	called := false
	r, err := f.service.RestoreBackupOperation(f.user.ID, writeBackupFile(t, &FullBackupData{Version: "2.3"}), id, func() error { called = true; return nil })
	if err == nil || r.State != "unknown" || called {
		t.Fatalf("unreserved operation must remain unknown without starting replacement: %#v %v before=%t", r, err, called)
	}
	if r, err = f.service.RestoreStatus(f.user.ID, id); err != nil || r.State != "unknown" {
		t.Fatalf("unreserved status: %#v %v", r, err)
	}
}

func TestRejectRestoreOperationPreservesCommittedStateAndOwner(t *testing.T) {
	for _, pending := range []bool{false, true} {
		state := "completed"
		if pending {
			state = "committed_pending"
		}
		t.Run(state, func(t *testing.T) {
			f := newBackupIntegrityFixture(t)
			defer clearAttachmentRecoveryPending(f.user.ID)
			if pending {
				f.service.attachmentCommit = func(*attachmentRestorePlan) error { return ErrAttachmentRecoveryPending }
				f.service.attachmentRetry = func(*attachmentRestorePlan) error { return ErrAttachmentRecoveryPending }
			}
			id := uuid.NewString()
			b := &FullBackupData{Version: "2.3", Attachments: []BackupAttachment{}}
			r, err := f.service.RestoreBackupOperation(f.user.ID, writeBackupFile(t, b), id, nil)
			if r.State != state || (err != nil) != pending {
				t.Fatalf("prepare restore: %#v %v", r, err)
			}
			var before, after model.SystemSetting
			if err := f.db.Where(&model.SystemSetting{Key: restoreOperationKey(f.user.ID, id)}).First(&before).Error; err != nil {
				t.Fatal(err)
			}
			r, err = f.service.RejectRestoreOperation(f.user.ID, id)
			if err != nil || r.State != state {
				t.Fatalf("rejection downgraded earlier commitment: %#v %v", r, err)
			}
			if err := f.db.Where(&model.SystemSetting{Key: before.Key}).First(&after).Error; err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(before, after) {
				t.Fatal("rejection mutated existing operation")
			}
			other := model.User{Username: "other-rejection-owner", PasswordHash: "hash"}
			if err := f.db.Create(&other).Error; err != nil {
				t.Fatal(err)
			}
			r, err = f.service.RejectRestoreOperation(other.ID, id)
			if err != nil || r.State != "not_committed" {
				t.Fatalf("cross-user rejection exposed another operation: %#v %v", r, err)
			}
			r, err = f.service.RestoreStatus(f.user.ID, id)
			if err != nil || r.State != state {
				t.Fatalf("other user's rejection changed original operation: %#v %v", r, err)
			}
		})
	}
}

func TestRejectRestoreOperationWriteFailureStaysUnknownUntilReadback(t *testing.T) {
	for _, afterCommit := range []bool{false, true} {
		name := "before_commit"
		if afterCommit {
			name = "lost_commit_ack"
		}
		t.Run(name, func(t *testing.T) {
			f := newBackupIntegrityFixture(t)
			id := uuid.NewString()
			callback := "test:rejection-write-failure"
			processor := f.db.Callback().Create().Before("gorm:create")
			if afterCommit {
				processor = f.db.Callback().Create().After("gorm:commit_or_rollback_transaction")
			}
			if err := processor.Register(callback, func(tx *gorm.DB) {
				if row, ok := tx.Statement.Dest.(*model.SystemSetting); ok && row.Key == restoreOperationKey(f.user.ID, id) {
					tx.AddError(errors.New("rejection persistence uncertain"))
				}
			}); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = f.db.Callback().Create().Remove(callback) })
			r, err := f.service.RejectRestoreOperation(f.user.ID, id)
			if err == nil || r.State != "unknown" {
				t.Fatalf("uncertain rejection claimed non-commit: %#v %v", r, err)
			}
			r, err = f.service.RestoreStatus(f.user.ID, id)
			want := "unknown"
			if afterCommit {
				want = "not_committed"
			}
			if err != nil || r.State != want {
				t.Fatalf("readback = %#v %v, want %s", r, err, want)
			}
		})
	}
}
