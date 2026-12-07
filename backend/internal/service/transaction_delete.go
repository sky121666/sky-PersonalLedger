package service

import (
	"errors"
	"strings"

	"github.com/sky/personal-ledger/internal/model"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var ErrInvalidTransactionDeleteRequest = errors.New("invalid transaction delete confirmation")

// HTTP callers must use the conditional entry points. Delete, DeleteBatch and
// deleteWithTx remain trusted in-process paths for rollback consumers.
func (s *TransactionService) DeleteWithRevision(id string, userID uint, revision string) error {
	return financeWriteTransaction(s.txRepo.DB(), func(txdb *gorm.DB) error {
		return s.deleteWithRevisionTx(txdb, id, userID, revision, true)
	})
}

func (s *TransactionService) DeleteBatchWithRevisions(ids []string, userID uint, revisions map[string]string) error {
	return s.deleteBatch(ids, userID, revisions, true)
}

func validateTransactionDeleteRevision(transaction *model.Transaction, revision string, required bool) error {
	if required && strings.TrimSpace(revision) == "" {
		return ErrTransactionRevisionRequired
	}
	if revision != "" && revision != TransactionEditVersion(transaction) {
		return ErrTransactionEditConflict
	}
	return nil
}

func (s *TransactionService) preflightDeleteRevisionsTx(txdb *gorm.DB, ids []string, userID uint, revisions map[string]string) error {
	if len(ids) == 0 {
		return ErrInvalidTransactionDeleteRequest
	}
	for index, id := range ids {
		if strings.TrimSpace(id) == "" || index > 0 && id == ids[index-1] {
			return ErrInvalidTransactionDeleteRequest
		}
		transaction, err := s.txRepo.GetByIDForUserWithDB(txdb.Clauses(clause.Locking{Strength: "UPDATE"}), id, userID)
		if err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrTransactionNotFound
			}
			return err
		}
		if isSystemTransaction(transaction) {
			return ErrSystemTransactionImmutable
		}
		if transaction.DebtOperationID != nil {
			return ErrManagedTransactionImmutable
		}
		if err := validateTransactionDeleteRevision(transaction, revisions[id], true); err != nil {
			return err
		}
	}
	if len(revisions) != len(ids) {
		return ErrInvalidTransactionDeleteRequest
	}
	return nil
}
