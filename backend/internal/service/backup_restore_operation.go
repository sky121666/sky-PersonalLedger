package service

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"mime/multipart"
	"strconv"
	"strings"

	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/model"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// Restore outcomes describe database commitment, not whether an HTTP request
// succeeded. They deliberately expose no paths, backup contents or credentials.
type RestoreResult struct {
	OperationID string   `json:"operation_id"`
	State       string   `json:"state"`
	Warnings    []string `json:"warnings,omitempty"`
}

type RestoreOutcomeError struct {
	State string
	Cause error
}

func (e *RestoreOutcomeError) Error() string        { return e.Cause.Error() }
func (e *RestoreOutcomeError) Unwrap() error        { return e.Cause }
func (e *RestoreOutcomeError) RestoreState() string { return e.State }
func restoreOutcome(state string, err error) error {
	return &RestoreOutcomeError{State: state, Cause: err}
}

var ErrRestoreOperationConflict = errors.New("restore operation ID was already used with a different file")
var ErrRestoreOperationID = errors.New("invalid restore operation ID")
var ErrPreRestoreBackup = errors.New("failed to create pre-restore backup")

// Operational records are deliberately excluded from portable backups. The
// commitment bit is written in the SAME transaction as replacement of the ledger.
// The supported topology is one writer process (also required for attachments).
type restoreOperation struct {
	ID         string                   `json:"id"`
	Digest     string                   `json:"digest"`
	Committed  bool                     `json:"committed"`
	Completed  bool                     `json:"completed"`
	Attachment *attachmentRestoreMarker `json:"attachment,omitempty"`
	Warnings   []string                 `json:"warnings,omitempty"`
}

func restoreOperationKey(user uint, id string) string {
	return restoreOperationPrefix(user) + strings.ReplaceAll(id, "-", "")
}

// At most 49 bytes even for uint64 owners; SystemSetting.Key is varchar(50).
func restoreOperationPrefix(user uint) string {
	return "br:" + strconv.FormatUint(uint64(user), 36) + ":"
}
func validRestoreOperationID(id string) bool {
	parsed, err := uuid.Parse(id)
	return err == nil && parsed.String() == id
}
func saveRestoreOperation(tx *gorm.DB, user uint, op restoreOperation) error {
	data, err := json.Marshal(op)
	if err != nil {
		return err
	}
	row := model.SystemSetting{Key: restoreOperationKey(user, op.ID), Value: string(data)}
	return tx.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "key"}}, DoUpdates: clause.AssignmentColumns([]string{"value", "updated_at"})}).Create(&row).Error
}
func (s *BackupService) readRestoreOperation(user uint, id string) (*restoreOperation, error) {
	var row model.SystemSetting
	err := s.db.Where(clause.Eq{Column: clause.Column{Name: "key"}, Value: restoreOperationKey(user, id)}).First(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var op restoreOperation
	if err = json.Unmarshal([]byte(row.Value), &op); err != nil {
		return nil, err
	}
	if op.ID != id {
		return nil, errors.New("restore operation record is inconsistent")
	}
	return &op, nil
}

// Caller holds restoreMu. A reserved record without the atomic commitment bit
// means no replacement committed, including after a process restart. A missing
// record remains unknown: a submitted request might not have reached us yet.
func (s *BackupService) restoreResultLocked(user uint, id string) (RestoreResult, error) {
	r := RestoreResult{OperationID: id, State: "unknown"}
	op, err := s.readRestoreOperation(user, id)
	if err != nil || op == nil {
		return r, err
	}
	r.Warnings = op.Warnings
	if !op.Committed {
		r.State = "not_committed"
		return r, nil
	}
	if op.Completed || op.Attachment == nil {
		r.State = "completed"
		return r, nil
	}
	r.State = "committed_pending"

	return r, nil
}

func (s *BackupService) RestoreStatus(user uint, id string) (RestoreResult, error) {
	if !validRestoreOperationID(id) {
		return RestoreResult{}, ErrRestoreOperationID
	}
	s.restoreMu.Lock()
	defer s.restoreMu.Unlock()
	return s.restoreResultLocked(user, id)
}

// RejectRestoreOperation records a request rejected before its file was parsed.
// It never reads backup data or changes the ledger. An empty digest permanently
// reserves a new ID against delayed POSTs; an existing operation keeps its actual
// outcome. An uncertain reservation write stays unknown until a later readback.
func (s *BackupService) RejectRestoreOperation(user uint, id string) (RestoreResult, error) {
	if !validRestoreOperationID(id) {
		return RestoreResult{OperationID: id, State: "not_committed"}, ErrRestoreOperationID
	}
	s.restoreMu.Lock()
	defer s.restoreMu.Unlock()
	return s.rejectRestoreOperationLocked(user, id)
}

// Caller holds restoreMu and has validated id. File-read rejection shares the
// same reservation contract as multipart parsing rejection in the handler.
func (s *BackupService) rejectRestoreOperationLocked(user uint, id string) (RestoreResult, error) {
	r, err := s.restoreResultLocked(user, id)
	if err != nil || r.State != "unknown" {
		return r, err
	}
	if err := saveRestoreOperation(s.db, user, restoreOperation{ID: id}); err != nil {
		return r, err
	}
	r.State = "not_committed"
	return r, nil
}

// A repeat returns the recorded outcome; it never replays replacement, even if
// the user has made other ledger changes since the original response was lost.
func (s *BackupService) RestoreBackupOperation(user uint, file *multipart.FileHeader, id string, before func() error) (RestoreResult, error) {
	r := RestoreResult{OperationID: id, State: "not_committed"}
	if !validRestoreOperationID(id) {
		return r, ErrRestoreOperationID
	}
	s.restoreMu.Lock()
	defer s.restoreMu.Unlock()
	op, err := s.readRestoreOperation(user, id)
	if err != nil {
		r.State = "unknown"
		return r, err
	}
	data, err := s.readRestoreFile(file)
	if err != nil {
		var checkErr error
		r, checkErr = s.rejectRestoreOperationLocked(user, id)
		return r, errors.Join(err, checkErr)
	}
	digest := sha256.Sum256(data)
	if op != nil {
		if op.Digest != hex.EncodeToString(digest[:]) {
			r.State = "unknown"
			return r, ErrRestoreOperationConflict
		}
		r, err = s.restoreResultLocked(user, id)
		if err == nil && r.State != "completed" {
			err = restoreOutcome(r.State, errors.New("restore operation requires reconciliation"))
		}
		return r, err
	}
	op = &restoreOperation{ID: id, Digest: hex.EncodeToString(digest[:])}
	if err = saveRestoreOperation(s.db, user, *op); err != nil {
		// Without a confirmed reservation a delayed same-ID request could still
		// arrive, so the client must reconcile before releasing its local claim.
		r.State = "unknown"
		return r, err
	}
	if before != nil {
		if err = before(); err != nil {
			return r, fmt.Errorf("%w: %w", ErrPreRestoreBackup, err)
		}
	}
	err = s.restoreBackupData(user, data, op)
	r, checkErr := s.restoreResultLocked(user, id)
	if checkErr != nil {
		r.State = "unknown"
		return r, errors.Join(err, checkErr)
	}
	if r.State == "completed" {
		// This is the fresh-operation path, still under restoreMu. A durable
		// completion readback reconciles this invocation even if an earlier
		// completion acknowledgement/read failed. Replays/status never clear
		// the gate, since it could belong to a later generation.
		clearAttachmentRecoveryPending(user)
		return r, nil
	}
	if err == nil {
		err = errors.New("restore result is not confirmed")
	}
	return r, restoreOutcome(r.State, err)
}

// Called only after durable attachment finalization, under the restore/storage
// barriers. Persist completion before another restore can replace this generation.
func (s *BackupService) completeRestoreGeneration(user uint, generation string) error {
	var rows []model.SystemSetting
	if err := s.db.Where(clause.Like{Column: clause.Column{Name: "key"}, Value: restoreOperationPrefix(user) + "%"}).Find(&rows).Error; err != nil {
		return err
	}
	for _, row := range rows {
		var op restoreOperation
		if err := json.Unmarshal([]byte(row.Value), &op); err != nil {
			return err
		}
		if !validRestoreOperationID(op.ID) || row.Key != restoreOperationKey(user, op.ID) {
			return errors.New("invalid restore operation record")
		}
		if !op.Committed || op.Completed || op.Attachment == nil || op.Attachment.Generation != generation {
			continue
		}
		op.Completed = true
		if err := saveRestoreOperation(s.db, user, op); err != nil {
			// Like the ledger commit, completion can be durable even when its
			// acknowledgement is lost. Only the same committed operation and
			// attachment generation authorize callers to reopen storage access.
			stored, checkErr := s.readRestoreOperation(user, op.ID)
			if checkErr != nil {
				return errors.Join(err, checkErr)
			}
			if stored == nil || !stored.Committed || !stored.Completed || stored.Digest != op.Digest ||
				stored.Attachment == nil || *stored.Attachment != *op.Attachment {
				return err
			}
			s.cleanupWarning(fmt.Errorf("restore completion acknowledgement lost after durable commit: %w", err))
		}
	}
	return nil
}
