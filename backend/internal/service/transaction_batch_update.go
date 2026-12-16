package service

import (
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/repository"
	"gorm.io/gorm"
)

var ErrInvalidTransactionBatchUpdate = errors.New("invalid transaction batch update")

type TransactionBatchUpdateItem struct {
	ID               string `json:"id"`
	ExpectedRevision string `json:"expected_revision"`
}

type TransactionBatchUpdateRequest struct {
	Items      []TransactionBatchUpdateItem `json:"items"`
	CategoryID *string                      `json:"category_id,omitempty"`
	AccountID  *string                      `json:"account_id,omitempty"`
	Tags       []string                     `json:"tags,omitzero"`
}

func validBatchValue(value string, limit int) bool {
	return value != "" && strings.TrimSpace(value) == value && utf8.ValidString(value) && utf8.RuneCountInString(value) <= limit && strings.IndexFunc(value, unicode.IsControl) < 0
}

func (r TransactionBatchUpdateRequest) validate() error {
	if len(r.Items) < 1 || len(r.Items) > 100 {
		return ErrInvalidTransactionBatchUpdate
	}
	fields := 0
	for _, id := range []*string{r.CategoryID, r.AccountID} {
		if id != nil {
			if !validBatchValue(*id, 36) {
				return ErrInvalidTransactionBatchUpdate
			}
			fields++
		}
	}
	if r.Tags != nil {
		fields++
		seen := map[string]bool{}
		for _, tag := range r.Tags {
			if !validBatchValue(tag, 50) || seen[tag] {
				return ErrInvalidTransactionBatchUpdate
			}
			seen[tag] = true
		}
	}
	if fields != 1 {
		return ErrInvalidTransactionBatchUpdate
	}
	seen := map[string]bool{}
	for _, item := range r.Items {
		if !validBatchValue(item.ID, 36) || seen[item.ID] {
			return ErrInvalidTransactionBatchUpdate
		}
		if strings.TrimSpace(item.ExpectedRevision) == "" {
			return ErrTransactionRevisionRequired
		}
		seen[item.ID] = true
	}
	return nil
}

func (r TransactionBatchUpdateRequest) lockedRows(db *gorm.DB, userID uint) ([]model.Transaction, error) {
	ids := make([]string, 0, len(r.Items))
	revisions := make(map[string]string, len(r.Items))
	for _, item := range r.Items {
		ids = append(ids, item.ID)
		revisions[item.ID] = item.ExpectedRevision
	}
	var rows []model.Transaction
	if err := financeQueryForUpdate(db).Where("user_id = ? AND id IN ?", userID, ids).Order("id").Find(&rows).Error; err != nil {
		return nil, err
	}
	if len(rows) != len(ids) {
		return nil, ErrTransactionNotFound
	}
	accounts := []*string{r.AccountID}
	for i := range rows {
		row := &rows[i]
		if _, ok := revisions[row.ID]; !ok {
			return nil, ErrTransactionNotFound
		}
		if isSystemTransaction(row) {
			return nil, ErrSystemTransactionImmutable
		}
		if (row.Source != "manual" && row.Source != "import" && row.Source != "template") ||
			(row.Type != "income" && row.Type != "expense") || isBusinessManagedTransaction(row) ||
			row.RecurringID != nil || row.ToAccountID != nil || row.PrincipalAmount != 0 || row.InterestAmount != 0 {
			return nil, ErrManagedTransactionImmutable
		}
		if row.Amount <= 0 {
			return nil, ErrInvalidTransactionAmount
		}
		if revisions[row.ID] != TransactionEditVersion(row) {
			return nil, ErrTransactionEditConflict
		}
		if row.AccountID == "" {
			return nil, ErrAccountNotFound
		}
		accounts = append(accounts, &row.AccountID)
	}
	locked, err := getAccountsForUserTx(db, userID, accounts...)
	if err != nil {
		return nil, err
	}
	for id, account := range locked {
		if id != account.ID || (r.AccountID != nil && id == *r.AccountID && account.IsArchived) {
			return nil, ErrAccountNotFound
		}
		if account.DebtTrackingMode != model.DebtModeLegacy {
			return nil, ErrManagedTransactionImmutable
		}
	}
	if r.CategoryID != nil {
		var category model.Category
		err := financeQueryForUpdate(db).First(&category, "user_id = ? AND id = ?", userID, *r.CategoryID).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrCategoryNotFound
		}
		if err != nil {
			return nil, err
		}
		if category.ID != *r.CategoryID {
			return nil, ErrCategoryNotFound
		}
		for _, row := range rows {
			if row.Type != category.Type {
				return nil, ErrCategoryTypeMismatch
			}
		}
	}
	if len(r.Tags) > 0 {
		var names []string
		if err := financeQueryForUpdate(db).Model(&model.Tag{}).Where("user_id = ? AND name IN ?", userID, r.Tags).Order("id").Pluck("name", &names).Error; err != nil {
			return nil, err
		}
		slices.Sort(names)
		if !slices.Equal(names, uniqueSortedStrings(r.Tags)) {
			return nil, ErrTagNotFound
		}
	}
	return rows, nil
}

// BatchUpdate writes only the selected column. Reconstructing a full PUT would
// reserialize historical dates and attachments and replay unrelated balances.
func (s *TransactionService) BatchUpdate(userID uint, r TransactionBatchUpdateRequest) (int, error) {
	if userID == 0 {
		return 0, ErrInvalidTransactionBatchUpdate
	}
	if err := r.validate(); err != nil {
		return 0, err
	}
	updated := 0
	err := financeWriteTransaction(s.txRepo.DB(), func(db *gorm.DB) error {
		rows, err := r.lockedRows(db, userID)
		if err != nil {
			return err
		}
		tags, err := json.Marshal(r.Tags)
		if err != nil {
			return err
		}
		tagRepo := repository.NewTagRepository(db)
		for i := range rows {
			row := &rows[i]
			changes := map[string]any{}
			switch {
			case r.AccountID != nil:
				if row.AccountID == *r.AccountID {
					continue
				}
				if err := s.revertBalanceChangesTx(db, row, true); err != nil {
					return err
				}
				changes["account_id"] = *r.AccountID
			case r.CategoryID != nil:
				if row.CategoryID != nil && *row.CategoryID == *r.CategoryID {
					continue
				}
				changes["category_id"] = *r.CategoryID
			default:
				removed, added := transactionTagNameDiff(row.Tags, string(tags))
				if len(removed) == 0 && len(added) == 0 {
					continue
				}
				if err := tagRepo.DecrementUsedCountsByNames(userID, removed); err != nil {
					return err
				}
				if err := tagRepo.IncrementUsedCountsByNames(userID, added); err != nil {
					return err
				}
				changes["tags"] = string(tags)
			}
			changes["updated_at"] = nextTransactionEditTime(db.NowFunc(), row.UpdatedAt)
			result := db.Model(&model.Transaction{}).Where("id = ? AND user_id = ?", row.ID, userID).Updates(changes)
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected != 1 {
				return ErrTransactionEditConflict
			}
			if r.AccountID != nil {
				row.AccountID = *r.AccountID
				if err := s.applyBalanceChangesTx(db, row, true); err != nil {
					return err
				}
			}
			updated++
		}
		return nil
	})
	if err != nil {
		return 0, err
	}
	return updated, nil
}
