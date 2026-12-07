package repository

import (
	"time"

	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/model"
	"gorm.io/gorm"
)

type AIReportRepository struct {
	db *gorm.DB
}

func NewAIReportRepository(db *gorm.DB) *AIReportRepository {
	return &AIReportRepository{db: db}
}

func (r *AIReportRepository) Create(report *model.AIReport) error {
	if report.ID == "" {
		report.ID = uuid.NewString()
	}
	return r.db.Create(report).Error
}

func (r *AIReportRepository) GetByID(id string) (*model.AIReport, error) {
	var report model.AIReport
	if err := r.db.First(&report, "id = ?", id).Error; err != nil {
		return nil, err
	}
	return &report, nil
}

func (r *AIReportRepository) GetByUserID(userID uint) ([]model.AIReport, error) {
	var reports []model.AIReport
	err := r.db.Where("user_id = ?", userID).
		Order("period_start DESC, created_at DESC").
		Find(&reports).Error
	return reports, err
}

func (r *AIReportRepository) GetReusableCompleted(userID uint, reportType string, start, end time.Time, providerID, modelName, promptVersion string) (*model.AIReport, error) {
	var report model.AIReport
	err := r.db.Where(
		"user_id = ? AND report_type = ? AND period_start = ? AND period_end = ? AND provider_id = ? AND model = ? AND prompt_version = ? AND status = ?",
		userID,
		reportType,
		start,
		end,
		providerID,
		modelName,
		promptVersion,
		"completed",
	).
		Order("updated_at DESC").
		First(&report).Error
	if err != nil {
		return nil, err
	}
	return &report, nil
}

func (r *AIReportRepository) Update(report *model.AIReport) error {
	// A restore can remove the task or replace it with historical content.
	// A late response may only finish the same running task, never upsert it.
	updatedAt := r.db.NowFunc()
	result := r.db.Model(&model.AIReport{}).
		Where("id = ? AND user_id = ? AND status = ?", report.ID, report.UserID, "running").
		Where("created_at = ? AND snapshot_json = ?", report.CreatedAt, report.SnapshotJSON).
		Where("report_type = ? AND provider_id = ? AND model = ? AND prompt_version = ?",
			report.ReportType, report.ProviderID, report.Model, report.PromptVersion).
		Updates(map[string]any{
			"status": report.Status, "content_json": report.ContentJSON, "error_message": report.ErrorMessage,
			"updated_at": updatedAt,
		})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return gorm.ErrRecordNotFound
	}
	report.UpdatedAt = updatedAt
	return nil
}

func (r *AIReportRepository) FailInterrupted(userID *uint, activeIDs []string, message string) error {
	query := r.db.Model(&model.AIReport{}).Where("status IN ?", []string{"running", "pending"})
	if userID != nil {
		query = query.Where("user_id = ?", *userID)
	}
	if len(activeIDs) > 0 {
		query = query.Where("id NOT IN ?", activeIDs)
	}
	return query.Updates(map[string]any{"status": "failed", "error_message": message}).Error
}

func (r *AIReportRepository) HasInterruptedPeriod(userID uint, reportType string, start, end time.Time, message string) (bool, error) {
	var count int64
	// Deleted interrupted history still blocks dispatch; deletion does not
	// authorize another model request.
	err := r.db.Unscoped().Model(&model.AIReport{}).
		Where("user_id = ? AND report_type = ? AND period_start = ? AND period_end = ?", userID, reportType, start, end).
		Where("status = ? AND error_message = ?", "failed", message).
		Count(&count).Error
	return count > 0, err
}

func (r *AIReportRepository) Delete(report *model.AIReport) error {
	return r.db.Delete(report).Error
}
