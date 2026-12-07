package service

import (
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
	"gorm.io/gorm"
)

func loadExactAccountBalances(db *gorm.DB, userID uint) ([]model.Account, error) {
	var rows []struct {
		model.Account
		StoredBalance int64 `gorm:"column:stored_balance"`
	}
	if err := db.Model(&model.Account{}).
		Select("accounts.*, accounts.current_balance_cents AS stored_balance").
		Where("user_id = ?", userID).Order("sort_order ASC, created_at ASC").Find(&rows).Error; err != nil {
		return nil, err
	}
	accounts := make([]model.Account, 0, len(rows))
	for _, row := range rows {
		minor, err := money.NewMinor(row.StoredBalance)
		if err != nil {
			return nil, ErrAccountSummaryOverflow
		}
		balance, err := money.FromMinor(minor)
		if err != nil {
			return nil, ErrAccountSummaryOverflow
		}
		row.Account.CurrentBalance = balance
		accounts = append(accounts, row.Account)
	}
	return accounts, nil
}
