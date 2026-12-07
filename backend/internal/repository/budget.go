package repository

import (
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
	"gorm.io/gorm"
)

type BudgetRepository struct {
	db *gorm.DB
}

func NewBudgetRepository(db *gorm.DB) *BudgetRepository {
	return &BudgetRepository{db: db}
}

func (r *BudgetRepository) Create(budget *model.Budget) error {
	return r.db.Create(budget).Error
}

func (r *BudgetRepository) GetByID(id string) (*model.Budget, error) {
	var budget model.Budget
	err := r.db.First(&budget, "id = ?", id).Error
	if err != nil {
		return nil, err
	}
	return &budget, nil
}

func (r *BudgetRepository) GetByUserID(userID uint) ([]model.Budget, error) {
	var rows []struct {
		model.Budget
		StoredAmount int64 `gorm:"column:stored_amount"`
	}
	err := r.db.Model(&model.Budget{}).
		Select("budgets.*, budgets.amount_cents AS stored_amount").
		Preload("Category", func(db *gorm.DB) *gorm.DB {
			return db.Unscoped().Where("user_id = ?", userID)
		}).
		Preload("Member", "user_id = ?", userID).
		Where("user_id = ?", userID).
		Find(&rows).Error
	if err != nil {
		return nil, err
	}
	budgets := make([]model.Budget, 0, len(rows))
	for _, row := range rows {
		minor, err := money.NewMinor(row.StoredAmount)
		if err != nil {
			return nil, err
		}
		row.Budget.Amount, err = money.FromMinor(minor)
		if err != nil {
			return nil, err
		}
		budgets = append(budgets, row.Budget)
	}
	return budgets, nil
}

func (r *BudgetRepository) GetTotalBudget(userID uint) (*model.Budget, error) {
	var budget model.Budget
	err := r.db.Where("user_id = ? AND category_id IS NULL AND member_id IS NULL", userID).First(&budget).Error
	if err != nil {
		return nil, err
	}
	return &budget, nil
}

func (r *BudgetRepository) GetByScope(userID uint, categoryID, memberID *string) (*model.Budget, error) {
	var budget model.Budget
	query := budgetScopeQuery(r.db, userID, categoryID, memberID)
	if err := query.First(&budget).Error; err != nil {
		return nil, err
	}
	return &budget, nil
}

func (r *BudgetRepository) Update(budget *model.Budget) error {
	return FinanceWriteTransaction(r.db, func(tx *gorm.DB) error {
		if _, err := NewUserRepository(tx).GetByIDForUpdate(budget.UserID); err != nil {
			return err
		}
		var original model.Budget
		if err := tx.Where("id = ? AND user_id = ?", budget.ID, budget.UserID).First(&original).Error; err != nil {
			return err
		}
		hasRevisions, err := budgetScopeHasRevisions(tx, original)
		if err != nil {
			return err
		}
		if hasRevisions {
			return ErrBudgetUpgradeRequired
		}
		hasRevisions, err = budgetScopeHasRevisions(tx, *budget)
		if err != nil {
			return err
		}
		if hasRevisions {
			return ErrBudgetUpgradeRequired
		}
		return tx.Save(budget).Error
	})
}

func (r *BudgetRepository) Delete(id string) error {
	owner, err := r.GetByID(id)
	if err != nil {
		return err
	}
	return FinanceWriteTransaction(r.db, func(tx *gorm.DB) error {
		// Lock before opening a scope snapshot so a concurrent first revision
		// cannot disappear behind a REPEATABLE READ snapshot.
		if _, err := NewUserRepository(tx).GetByIDForUpdate(owner.UserID); err != nil {
			return err
		}
		var budget model.Budget
		if err := tx.Where("id = ? AND user_id = ?", id, owner.UserID).First(&budget).Error; err != nil {
			return err
		}
		hasRevisions, err := budgetScopeHasRevisions(tx, budget)
		if err != nil {
			return err
		}
		if hasRevisions {
			return ErrBudgetUpgradeRequired
		}
		return tx.Where("id = ? AND user_id = ?", id, owner.UserID).Delete(&model.Budget{}).Error
	})
}

func (r *BudgetRepository) DeleteAllByUserID(userID uint) error {
	return r.db.Where("user_id = ?", userID).Delete(&model.Budget{}).Error
}
