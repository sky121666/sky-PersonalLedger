package service

import (
	"errors"
	"testing"
	"time"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
)

func TestBudgetRevisionInternalCallRejectsUnroundedAmount(t *testing.T) {
	for _, tc := range []struct {
		name   string
		amount money.Amount
		active bool
	}{
		{"positive-subcent", 1.001, true},
		{"tiny-subcent", 1.000000001, true},
		{"negative-inactive", -0.004, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			svc, _, db, userID := budgetRevisionFixture(t)
			req := budgetRevisionRequest(time.Now().In(time.Local).Format("2006-01"), 0, tc.amount, tc.active)
			if _, err := svc.SetRevision(userID, req); !errors.Is(err, ErrInvalidBudgetRevision) {
				t.Fatalf("unrounded internal amount accepted: %v", err)
			}
			var count int64
			if err := db.Model(&model.BudgetRevision{}).Count(&count).Error; err != nil || count != 0 {
				t.Fatalf("invalid internal amount wrote facts: count=%d error=%v", count, err)
			}
		})
	}
}
