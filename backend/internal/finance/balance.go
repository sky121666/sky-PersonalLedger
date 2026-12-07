package finance

import (
	"errors"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
	"gorm.io/gorm"
)

var ErrBalanceRange = errors.New("account balance exceeds supported minor-unit range")

// ApplyBalanceDelta changes only the owned, non-deleted account. Bounds and addition
// are part of one SQL statement, so concurrent writers cannot pass a stale
// preflight and overflow. Business writes supply their surrounding transaction.
func ApplyBalanceDelta(db *gorm.DB, userID uint, accountID string, delta money.Minor) error {
	lower, upper := -money.MaxMinorUnits, money.MaxMinorUnits
	cents := delta.Cents()
	if cents > 0 {
		upper -= cents
	} else {
		lower -= cents
	}
	result := db.Model(&model.Account{}).
		Where("id = ? AND user_id = ?", accountID, userID).
		Where("current_balance_cents BETWEEN ? AND ?", lower, upper).
		Update("current_balance_cents", gorm.Expr("current_balance_cents + ?", cents))
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 1 {
		return nil
	}
	// MySQL can report zero changed rows for a valid zero delta. Distinguish
	// that no-op from missing ownership and a rejected range without retrying.
	var account struct {
		Balance int64 `gorm:"column:current_balance_cents"`
	}
	if err := db.Model(&model.Account{}).Select("current_balance_cents").
		Where("id = ? AND user_id = ?", accountID, userID).Take(&account).Error; err != nil {
		return err
	}
	if cents == 0 && account.Balance >= lower && account.Balance <= upper {
		return nil
	}
	return ErrBalanceRange
}
