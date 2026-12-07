package service

import (
	"errors"

	"github.com/sky/personal-ledger/internal/finance"
	"github.com/sky/personal-ledger/internal/money"
	"gorm.io/gorm"
)

// Compatibility adapters keep existing module contracts while the finance
// package owns the lock and checked integer write. They do not open a second
// transaction or create another SQLite mutex.
func financeWriteTransaction(db *gorm.DB, fn func(*gorm.DB) error) error {
	return finance.WriteTransaction(db, fn)
}

func financeQueryForUpdate(db *gorm.DB) *gorm.DB {
	return finance.QueryForUpdate(db)
}

func updateAccountBalanceForUserTx(txdb *gorm.DB, accountID string, userID uint, delta money.Amount) error {
	minor, err := delta.MinorUnits()
	if err != nil {
		return err
	}
	err = finance.ApplyBalanceDelta(txdb, userID, accountID, minor)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return ErrAccountNotFound
	}
	return err
}
