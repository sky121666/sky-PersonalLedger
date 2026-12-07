package repository

import (
	"errors"
	"math"
	"time"

	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
	"gorm.io/gorm"
)

var (
	ErrBudgetRevisionConflict = errors.New("budget revision changed; reload before changing the rule")
	ErrBudgetUpgradeRequired  = errors.New("this budget uses recorded monthly rules; upgrade the client to change it")
	ErrBudgetRevisionMonth    = errors.New("invalid budget month")
)

const (
	BudgetBasisTrial    = "current_settings_trial"
	BudgetBasisRecorded = "recorded"
	BudgetBasisUnknown  = "unknown"
	BudgetBasisInactive = "inactive"
)

type BudgetMonthMetadata struct {
	ContractVersion       int    `json:"contract_version"`
	Month                 string `json:"month"`
	CurrentMonth          string `json:"current_month"`
	NextMonth             string `json:"next_month"`
	MonthTimezone         string `json:"month_timezone"`
	UnknownScopeCount     int    `json:"unknown_scope_count"`
	MonthUTCOffsetSeconds int    `json:"month_utc_offset_seconds"`
	MonthTimezoneBasis    string `json:"month_timezone_basis"`
}

type ResolvedBudget struct {
	Budget          model.Budget
	AppliedRevision *model.BudgetRevision
	LatestRevision  uint64
	ScopeBasis      string
}

type BudgetMonthResolution struct {
	Metadata BudgetMonthMetadata
	Budgets  []ResolvedBudget
}

// ResolveByMonth uses this repository's DB handle, including an existing
// report read snapshot. It never materializes or backfills monthly rows.
func (r *BudgetRepository) ResolveByMonth(userID uint, month string) (*BudgetMonthResolution, error) {
	now := time.Now().In(time.Local)
	current := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.Local)
	zoneName, offset := now.Zone()
	locationName := time.Local.String()
	if locationName == "Local" || locationName == "" {
		locationName = zoneName
	}
	if month == "" {
		month = current.Format("2006-01")
	}
	if _, err := time.ParseInLocation("2006-01", month, time.Local); err != nil {
		return nil, ErrBudgetRevisionMonth
	}
	result := &BudgetMonthResolution{
		Metadata: BudgetMonthMetadata{
			ContractVersion: 1, Month: month,
			CurrentMonth: current.Format("2006-01"), NextMonth: current.AddDate(0, 1, 0).Format("2006-01"),
			MonthTimezone: locationName, MonthUTCOffsetSeconds: offset, MonthTimezoneBasis: "server_local",
		},
		Budgets: []ResolvedBudget{},
	}
	budgets, err := r.GetByUserID(userID)
	if err != nil {
		return nil, err
	}
	if len(budgets) == 0 {
		return result, nil
	}
	ids := make([]string, len(budgets))
	for i := range budgets {
		ids[i] = budgets[i].ID
	}
	var revisions []struct {
		model.BudgetRevision
		StoredAmount int64 `gorm:"column:stored_amount"`
	}
	if err := r.db.Model(&model.BudgetRevision{}).
		Select("budget_revisions.*, budget_revisions.amount_cents AS stored_amount").
		Where("user_id = ? AND budget_id IN ?", userID, ids).Find(&revisions).Error; err != nil {
		return nil, err
	}
	byBudget := make(map[string][]model.BudgetRevision)
	for _, revision := range revisions {
		minor, err := money.NewMinor(revision.StoredAmount)
		if err != nil {
			return nil, err
		}
		revision.BudgetRevision.Amount, err = money.FromMinor(minor)
		if err != nil {
			return nil, err
		}
		byBudget[revision.BudgetID] = append(byBudget[revision.BudgetID], revision.BudgetRevision)
	}
	for _, budget := range budgets {
		resolved := ResolvedBudget{Budget: budget, ScopeBasis: BudgetBasisTrial}
		legacyTrial := false
		for _, revision := range byBudget[budget.ID] {
			if revision.Revision == 1 && revision.LegacyTrialMonth == month {
				legacyTrial = true
			}
			if revision.Revision > resolved.LatestRevision {
				resolved.LatestRevision = revision.Revision
			}
			if revision.EffectiveMonth > month {
				continue
			}
			applied := resolved.AppliedRevision
			if applied == nil || revision.EffectiveMonth > applied.EffectiveMonth ||
				revision.EffectiveMonth == applied.EffectiveMonth && revision.Revision > applied.Revision {
				copy := revision
				resolved.AppliedRevision = &copy
			}
		}
		if resolved.LatestRevision != 0 {
			switch applied := resolved.AppliedRevision; {
			case applied == nil && legacyTrial:
				resolved.ScopeBasis = BudgetBasisTrial
			case applied == nil:
				resolved.ScopeBasis = BudgetBasisUnknown
				resolved.Budget.Amount = 0
				resolved.Budget.IsActive = false
				result.Metadata.UnknownScopeCount++
			case !applied.IsActive:
				resolved.ScopeBasis = BudgetBasisInactive
				resolved.Budget.Amount = applied.Amount
				resolved.Budget.AlertThreshold = applied.AlertThreshold
				resolved.Budget.IsActive = false
			default:
				resolved.ScopeBasis = BudgetBasisRecorded
				resolved.Budget.Amount = applied.Amount
				resolved.Budget.AlertThreshold = applied.AlertThreshold
				resolved.Budget.IsActive = true
			}
		}
		result.Budgets = append(result.Budgets, resolved)
	}
	return result, nil
}

func budgetScopeQuery(db *gorm.DB, userID uint, categoryID, memberID *string) *gorm.DB {
	query := db.Where("user_id = ?", userID)
	if categoryID == nil {
		query = query.Where("category_id IS NULL")
	} else {
		query = query.Where("category_id = ?", *categoryID)
	}
	if memberID == nil {
		return query.Where("member_id IS NULL")
	}
	return query.Where("member_id = ?", *memberID)
}

func budgetHasRevisions(db *gorm.DB, id string, userID uint) (bool, error) {
	var count int64
	err := db.Model(&model.BudgetRevision{}).Where("budget_id = ? AND user_id = ?", id, userID).Count(&count).Error
	return count != 0, err
}

func budgetScopeHasRevisions(db *gorm.DB, budget model.Budget) (bool, error) {
	identities := budgetScopeQuery(db.Model(&model.Budget{}), budget.UserID, budget.CategoryID, budget.MemberID).Select("id")
	var count int64
	err := db.Model(&model.BudgetRevision{}).Where("user_id = ? AND budget_id IN (?)", budget.UserID, identities).Count(&count).Error
	return count != 0, err
}

func sameBudgetRevision(a, b *model.BudgetRevision) bool {
	return a.EffectiveMonth == b.EffectiveMonth && a.Amount.Cents() == b.Amount.Cents() &&
		a.AlertThreshold == b.AlertThreshold && a.IsActive == b.IsActive
}

func budgetRevisionReplay(db *gorm.DB, budgetID string, userID uint, expected uint64, candidate *model.BudgetRevision) (*model.BudgetRevision, error) {
	if expected == math.MaxUint64 {
		return nil, nil
	}
	var revision model.BudgetRevision
	err := db.Where("budget_id = ? AND user_id = ? AND revision = ?", budgetID, userID, expected+1).First(&revision).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if sameBudgetRevision(&revision, candidate) {
		return &revision, nil
	}
	return nil, nil
}

// FindRevisionReplay precedes present-day effective-month and reference checks:
// an already committed request remains retryable after a month or archive change.
func (r *BudgetRepository) FindRevisionReplay(userID uint, categoryID, memberID *string, expected uint64, candidate *model.BudgetRevision) (*model.BudgetRevision, error) {
	budget, err := r.GetByScope(userID, categoryID, memberID)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return budgetRevisionReplay(r.db, budget.ID, userID, expected, candidate)
}

func (r *BudgetRepository) AppendRevision(userID uint, categoryID, memberID *string, expected uint64, candidate *model.BudgetRevision) (*model.BudgetRevision, error) {
	var result *model.BudgetRevision
	err := FinanceWriteTransaction(r.db, func(tx *gorm.DB) error {
		if _, err := NewUserRepository(tx).GetByIDForUpdate(userID); err != nil {
			return err
		}
		var scopes []model.Budget
		if err := budgetScopeQuery(tx, userID, categoryID, memberID).Find(&scopes).Error; err != nil {
			return err
		}
		if len(scopes) > 1 {
			return ErrBudgetRevisionConflict
		}
		var budget model.Budget
		existingLegacy := len(scopes) == 1
		if len(scopes) == 0 {
			if expected != 0 {
				return ErrBudgetRevisionConflict
			}
			budget = model.Budget{
				ID: uuid.NewString(), UserID: userID, CategoryID: categoryID, MemberID: memberID,
				Amount: candidate.Amount, AlertThreshold: candidate.AlertThreshold,
			}
			if err := tx.Create(&budget).Error; err != nil {
				return err
			}
		} else {
			budget = scopes[0]
		}
		replay, err := budgetRevisionReplay(tx, budget.ID, userID, expected, candidate)
		if err != nil {
			return err
		}
		if replay != nil {
			result = replay
			return nil
		}
		var latest model.BudgetRevision
		err = tx.Where("budget_id = ? AND user_id = ?", budget.ID, userID).Order("revision DESC").First(&latest).Error
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		if expected != latest.Revision || expected == math.MaxUint64 {
			return ErrBudgetRevisionConflict
		}
		revision := *candidate
		revision.ID = uuid.NewString()
		revision.UserID = userID
		revision.BudgetID = budget.ID
		revision.Revision = expected + 1
		revision.CreatedAt = time.Now()
		revision.LegacyTrialMonth = ""
		if existingLegacy && latest.Revision == 0 {
			now := time.Now().In(time.Local)
			current := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.Local)
			if revision.EffectiveMonth == current.AddDate(0, 1, 0).Format("2006-01") {
				revision.LegacyTrialMonth = current.Format("2006-01")
			}
		}
		if err := tx.Create(&revision).Error; err != nil {
			return err
		}
		result = &revision
		return nil
	})
	return result, err
}

// SetLegacyScope keeps legacy template writes atomic with the version guard.
func (r *BudgetRepository) SetLegacyScope(userID uint, categoryID, memberID *string, amount money.Amount, threshold int) (*model.Budget, error) {
	var result *model.Budget
	err := FinanceWriteTransaction(r.db, func(tx *gorm.DB) error {
		if _, err := NewUserRepository(tx).GetByIDForUpdate(userID); err != nil {
			return err
		}
		var budgets []model.Budget
		err := budgetScopeQuery(tx, userID, categoryID, memberID).Order("id").Find(&budgets).Error
		if err != nil {
			return err
		}
		for _, row := range budgets {
			hasRevisions, err := budgetHasRevisions(tx, row.ID, userID)
			if err != nil {
				return err
			}
			if hasRevisions {
				return ErrBudgetUpgradeRequired
			}
		}
		var budget model.Budget
		err = gorm.ErrRecordNotFound
		if len(budgets) > 0 {
			budget = budgets[0]
			err = nil
		}
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		if err == nil {
			hasRevisions, err := budgetHasRevisions(tx, budget.ID, userID)
			if err != nil {
				return err
			}
			if hasRevisions {
				return ErrBudgetUpgradeRequired
			}
			budget.Amount = amount
			if threshold > 0 {
				budget.AlertThreshold = threshold
			}
			if err := tx.Save(&budget).Error; err != nil {
				return err
			}
		} else {
			budget = model.Budget{ID: uuid.NewString(), UserID: userID, CategoryID: categoryID, MemberID: memberID, Amount: amount, AlertThreshold: threshold}
			if budget.AlertThreshold == 0 {
				budget.AlertThreshold = 80
			}
			if err := tx.Create(&budget).Error; err != nil {
				return err
			}
		}
		result = &budget
		return nil
	})
	return result, err
}
