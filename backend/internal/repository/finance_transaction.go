package repository

import (
	"github.com/sky/personal-ledger/internal/finance"
	"gorm.io/gorm"
)

// FinanceWriteTransaction serializes SQLite financial/reference writers in the
// supported single-write-instance deployment. Server databases use row locks.
func FinanceWriteTransaction(db *gorm.DB, fn func(*gorm.DB) error) error {
	return finance.WriteTransaction(db, fn)
}

func FinanceQueryForUpdate(db *gorm.DB) *gorm.DB {
	return finance.QueryForUpdate(db)
}
