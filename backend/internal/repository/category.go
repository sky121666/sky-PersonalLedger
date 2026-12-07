package repository

import (
	"github.com/sky/personal-ledger/internal/model"
	"gorm.io/gorm"
)

type CategoryRepository struct {
	db *gorm.DB
}

func NewCategoryRepository(db *gorm.DB) *CategoryRepository {
	return &CategoryRepository{db: db}
}

func (r *CategoryRepository) Create(category *model.Category) error {
	return r.db.Create(category).Error
}

func (r *CategoryRepository) GetByID(id string) (*model.Category, error) {
	var category model.Category
	err := r.db.First(&category, "id = ?", id).Error
	if err != nil {
		return nil, err
	}
	return &category, nil
}

func (r *CategoryRepository) GetByUserID(userID uint, categoryType string) ([]model.Category, error) {
	var categories []model.Category
	query := r.db.Where("user_id = ?", userID)
	if categoryType != "" {
		query = query.Where("type = ?", categoryType)
	}
	err := query.Order("sort_order ASC, created_at ASC").Find(&categories).Error
	return categories, err
}

// GetHistoricalByUserID resolves names for existing ledger records without
// making retired categories available when creating new records.
func (r *CategoryRepository) GetHistoricalByUserID(userID uint, categoryType string) ([]model.Category, error) {
	var categories []model.Category
	query := r.db.Unscoped().Where("user_id = ?", userID)
	if categoryType != "" {
		query = query.Where("type = ?", categoryType)
	}
	err := query.Find(&categories).Error
	return categories, err
}

func (r *CategoryRepository) Update(category *model.Category) error {
	// Save can upsert a stale pre-retirement snapshot and clear DeletedAt.
	// Update editable metadata only, while the owned row is still active.
	result := r.db.Model(category).Where("user_id = ?", category.UserID).
		Updates(map[string]any{"name": category.Name, "icon": category.Icon, "color": category.Color})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return gorm.ErrRecordNotFound
	}
	return nil
}

func (r *CategoryRepository) Delete(id string) error {
	return r.db.Delete(&model.Category{}, "id = ?", id).Error
}

// HasReferencesWithDB includes deleted history and inactive configurations.
// Financial categories are flat; inventory subcategories use a separate model.
func (r *CategoryRepository) HasReferencesWithDB(db *gorm.DB, id string, userID uint) (bool, error) {
	for _, reference := range []any{&model.Transaction{}, &model.QuickTemplate{}, &model.Budget{}, &model.RecurringTransaction{}} {
		var count int64
		if err := db.Unscoped().Model(reference).
			Where("category_id = ? AND user_id = ?", id, userID).
			Count(&count).Error; err != nil {
			return false, err
		}
		if count > 0 {
			return true, nil
		}
	}
	return false, nil
}

func (r *CategoryRepository) DeleteForUserWithDB(db *gorm.DB, id string, userID uint) error {
	result := db.Where("id = ? AND user_id = ?", id, userID).Delete(&model.Category{})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return gorm.ErrRecordNotFound
	}
	return nil
}

func (r *CategoryRepository) DeleteAllByUserID(userID uint) error {
	return r.db.Where("user_id = ?", userID).Delete(&model.Category{}).Error
}

func (r *CategoryRepository) CreateBatch(categories []model.Category) error {
	return r.db.Create(&categories).Error
}

func (r *CategoryRepository) DB() *gorm.DB {
	return r.db
}
