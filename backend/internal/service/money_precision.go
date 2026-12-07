package service

import (
	"github.com/sky/personal-ledger/internal/money"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// roundMoney normalizes an API amount to the integer minor-unit boundary.
func roundMoney(value money.Amount) money.Amount {
	return value.Add(0)
}

func roundedTotalPaidDelta(_ *gorm.DB, delta money.Amount) clause.Expr {
	// Bind the checked SQL adapter instead of silently coercing invalid input
	// to zero through the deprecated Cents helper.
	return gorm.Expr("total_paid_cents + ?", delta)
}
