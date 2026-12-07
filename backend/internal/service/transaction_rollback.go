package service

import (
	"errors"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func loadLinkedReminderForRollbackTx(txdb *gorm.DB, tx *model.Transaction) (*model.Reminder, error) {
	if tx.ReminderID == nil || *tx.ReminderID == "" {
		return nil, nil
	}

	var reminder model.Reminder
	if err := txdb.Unscoped().Clauses(clause.Locking{Strength: "UPDATE"}).
		First(&reminder, "id = ? AND user_id = ?", *tx.ReminderID, tx.UserID).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrReminderRollbackUnverified
		}
		return nil, err
	}
	return &reminder, nil
}

// revertReminderPaymentTx reverts reminder and debt-account state atomically
// with the linked transaction deletion.
func (s *TransactionService) revertReminderPaymentTx(txdb *gorm.DB, tx *model.Transaction, reminder *model.Reminder) error {
	if reminder == nil {
		return nil
	}

	amount := tx.Amount
	principalAmount, interestAmount, err := normalizeReminderPaymentSplit(RecordPaymentRequest{
		Amount: amount, PrincipalAmount: tx.PrincipalAmount, InterestAmount: tx.InterestAmount,
	})
	if err != nil {
		return ErrReminderRollbackUnverified
	}
	if err := validateReminderRollbackEvidenceTx(txdb, tx, reminder, principalAmount); err != nil {
		return err
	}
	if reminder.TotalPaid < amount || reminder.InterestPaid < interestAmount {
		return ErrReminderRollbackUnverified
	}

	originalTotalPaid, originalInterestPaid := reminder.TotalPaid, reminder.InterestPaid
	originalBalance := reminder.CurrentBalance
	reminder.TotalPaid, err = reminder.TotalPaid.SubChecked(amount)
	if err != nil || reminder.TotalPaid < 0 {
		return ErrReminderRollbackUnverified
	}
	reminder.InterestPaid, err = reminder.InterestPaid.SubChecked(interestAmount)
	if err != nil || reminder.InterestPaid < 0 {
		return ErrReminderRollbackUnverified
	}

	if reminder.CurrentBalance != nil {
		newBalance, err := reminder.CurrentBalance.AddChecked(principalAmount)
		if err != nil || newBalance < 0 {
			return ErrReminderRollbackUnverified
		}
		reminder.CurrentBalance = &newBalance
	}

	if reminder.PaidOffAt != nil && reminder.CurrentBalance != nil && *reminder.CurrentBalance > 0 {
		reminder.PaidOffAt = nil
	}

	update := txdb.Unscoped().Model(&model.Reminder{}).
		Where("id = ? AND user_id = ? AND total_paid_cents = ? AND interest_paid_cents = ?",
			reminder.ID, tx.UserID, originalTotalPaid, originalInterestPaid)
	if originalBalance == nil {
		update = update.Where("current_balance_cents IS NULL")
	} else {
		update = update.Where("current_balance_cents = ?", *originalBalance)
	}
	result := update.Updates(map[string]any{
		"total_paid_cents":      reminder.TotalPaid,
		"interest_paid_cents":   reminder.InterestPaid,
		"current_balance_cents": reminder.CurrentBalance,
		"paid_off_at":           reminder.PaidOffAt,
	})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return ErrConcurrentBalanceUpdate
	}

	if principalAmount > 0 && reminder.AccountID != nil && *reminder.AccountID != "" {
		var account model.Account
		if err := txdb.Clauses(clause.Locking{Strength: "UPDATE"}).
			First(&account, "id = ? AND user_id = ?", *reminder.AccountID, tx.UserID).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrAccountNotFound
			}
			return err
		}
		if account.TotalPaid < principalAmount {
			return ErrReminderRollbackUnverified
		}
		originalAccountBalance, originalAccountPaid := account.CurrentBalance, account.TotalPaid
		account.CurrentBalance, err = account.CurrentBalance.AddChecked(principalAmount)
		if err != nil || account.CurrentBalance < 0 {
			return ErrReminderRollbackUnverified
		}
		account.TotalPaid, err = account.TotalPaid.SubChecked(principalAmount)
		if err != nil || account.TotalPaid < 0 {
			return ErrReminderRollbackUnverified
		}
		if account.PaidOffAt != nil && account.CurrentBalance > 0 {
			account.PaidOffAt = nil
		}
		if err := logAccountBalanceChangeTx(
			txdb,
			s.accountLogSvc,
			tx.UserID,
			account.ID,
			"rollback",
			principalAmount,
			principalAmount,
			&tx.ID,
			&reminder.ID,
			nil,
			"撤回还款负债调整",
			true,
		); err != nil {
			return err
		}
		result := txdb.Model(&model.Account{}).
			Where("id = ? AND user_id = ? AND current_balance_cents = ? AND total_paid_cents = ?",
				account.ID, tx.UserID, originalAccountBalance, originalAccountPaid).
			Updates(map[string]any{
				"current_balance_cents": account.CurrentBalance,
				"total_paid_cents":      account.TotalPaid,
				"paid_off_at":           account.PaidOffAt,
			})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected != 1 {
			return ErrConcurrentBalanceUpdate
		}
	}
	return nil
}

// A historical target or clamped payment must never be inferred from the
// reminder's current binding. Missing or conflicting evidence requires review.
func validateReminderRollbackEvidenceTx(txdb *gorm.DB, tx *model.Transaction, reminder *model.Reminder, principal money.Amount) error {
	var logs []model.AccountLog
	if err := txdb.Where("user_id = ? AND transaction_id = ? AND type = ?", tx.UserID, tx.ID, "adjustment").
		Find(&logs).Error; err != nil {
		return err
	}
	target := normalizeOptionalString(reminder.AccountID)
	if principal == 0 {
		if len(logs) != 0 {
			return ErrReminderRollbackUnverified
		}
		return nil
	}
	if target == nil || len(logs) != 1 {
		return ErrReminderRollbackUnverified
	}
	log := logs[0]
	principalMinor, principalErr := principal.MinorUnits()
	loggedMinor, loggedErr := log.Amount.MinorUnits()
	delta, deltaErr := log.BalanceBefore.SubChecked(log.BalanceAfter)
	deltaMinor, deltaMinorErr := delta.MinorUnits()
	if log.AccountID != *target || log.ReminderID == nil || *log.ReminderID != reminder.ID ||
		principalErr != nil || loggedErr != nil || deltaErr != nil || deltaMinorErr != nil ||
		loggedMinor != principalMinor || deltaMinor != principalMinor {
		return ErrReminderRollbackUnverified
	}
	return nil
}

// revertLendingTransactionTx reverts lending totals when a linked transaction is deleted.
func (s *TransactionService) revertLendingTransactionTx(txdb *gorm.DB, tx *model.Transaction) error {
	if tx.LendingID == nil || *tx.LendingID == "" {
		return nil
	}

	var lending model.Lending
	if err := txdb.Unscoped().Clauses(clause.Locking{Strength: "UPDATE"}).
		First(&lending, "id = ? AND user_id = ?", *tx.LendingID, tx.UserID).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrLendingNotFound
		}
		return err
	}
	originalBalanceValue, originalRepaidValue := lending.CurrentBalance, lending.TotalRepaid
	originalBalance, err := lending.CurrentBalance.MinorUnits()
	if err != nil {
		return ErrInvalidAmount
	}
	originalTotalRepaid, err := lending.TotalRepaid.MinorUnits()
	if err != nil {
		return ErrInvalidAmount
	}
	amountMinor, err := tx.Amount.MinorUnits()
	if err != nil || amountMinor.Cents() <= 0 {
		return ErrInvalidAmount
	}
	var storedTransaction struct {
		Amount int64 `gorm:"column:amount_cents"`
	}
	if err := txdb.Model(&model.Transaction{}).Select("amount_cents").
		Where("id = ? AND user_id = ?", tx.ID, tx.UserID).Take(&storedTransaction).Error; err != nil {
		return err
	}
	if storedTransaction.Amount != amountMinor.Cents() {
		return ErrConcurrentBalanceUpdate
	}
	originalIsSettled := lending.IsSettled

	isRepayment := (lending.Type == "lend_out" && tx.Type == "income") ||
		(lending.Type == "borrow_in" && tx.Type == "expense")

	if isRepayment {
		repaidMinor, err := originalTotalRepaid.Sub(amountMinor)
		if err != nil {
			return ErrInvalidAmount
		}
		if repaidMinor.Cents() < 0 {
			lending.TotalRepaid = 0
		} else {
			lending.TotalRepaid, err = money.FromMinor(repaidMinor)
			if err != nil {
				return ErrInvalidAmount
			}
		}
		lending.CurrentBalance, err = lending.CurrentBalance.AddChecked(tx.Amount)
		if err != nil {
			return ErrInvalidAmount
		}

		if lending.IsSettled && lending.CurrentBalance > 0 {
			lending.IsSettled = false
			lending.SettledAt = nil
		}

		if err := txdb.Where("user_id = ? AND transaction_id = ?", tx.UserID, tx.ID).
			Delete(&model.LendingRecord{}).Error; err != nil {
			return err
		}
	} else {
		balanceMinor, err := originalBalance.Sub(amountMinor)
		if err != nil {
			return ErrInvalidAmount
		}
		if balanceMinor.Cents() < 0 {
			lending.CurrentBalance = 0
		} else {
			lending.CurrentBalance, err = money.FromMinor(balanceMinor)
			if err != nil {
				return ErrInvalidAmount
			}
		}
	}

	update := txdb.Unscoped().Model(&model.Lending{}).
		Where(
			"id = ? AND user_id = ? AND current_balance_cents = ? AND total_repaid_cents = ? AND is_settled = ?",
			lending.ID,
			tx.UserID,
			originalBalance.Cents(),
			originalTotalRepaid.Cents(),
			originalIsSettled,
		)
	result := update.Updates(map[string]any{
		"current_balance_cents": lending.CurrentBalance,
		"total_repaid_cents":    lending.TotalRepaid,
		"is_settled":            lending.IsSettled,
		"settled_at":            lending.SettledAt,
	})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		if result.RowsAffected != 0 || lending.CurrentBalance != originalBalanceValue ||
			lending.TotalRepaid != originalRepaidValue || lending.IsSettled != originalIsSettled {
			return ErrConcurrentBalanceUpdate
		}
		var matched int64
		if err := update.Count(&matched).Error; err != nil {
			return err
		}
		if matched != 1 {
			return ErrConcurrentBalanceUpdate
		}
	}
	return nil
}
