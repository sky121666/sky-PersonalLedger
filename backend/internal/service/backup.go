package service

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"mime/multipart"
	"sync"
	"time"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/repository"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

var ErrInvalidBackupData = errors.New("backup contains no restorable data")
var ErrInvalidBackupFormat = errors.New("invalid backup file")
var ErrBackupFileTooLarge = errors.New("backup file exceeds restore size limit")
var ErrBackupRecordLimitExceeded = errors.New("backup record limit exceeded")
var ErrAttachmentRecoveryPending = errors.New("committed attachment recovery is pending")
var ErrBackupAttachmentIntegrity = errors.New("backup attachment references are incomplete")

const defaultMaxBackupRestoreBytes int64 = 64 << 20

type BackupService struct {
	db                 *gorm.DB
	accountRepo        *repository.AccountRepository
	categoryRepo       *repository.CategoryRepository
	transactionRepo    *repository.TransactionRepository
	budgetRepo         *repository.BudgetRepository
	reminderRepo       *repository.ReminderRepository
	lendingRepo        *repository.LendingRepository
	templateRepo       *repository.TemplateRepository
	notificationRepo   *repository.NotificationRepository
	tagRepo            *repository.TagRepository
	userRepo           *repository.UserRepository
	familyMemberRepo   *repository.FamilyMemberRepository
	aiReportRepo       *repository.AIReportRepository
	maxRestoreBytes    int64
	uploadService      *UploadService
	dbTransaction      func(func(*gorm.DB) error) error
	attachmentCommit   func(*attachmentRestorePlan) error
	attachmentRetry    func(*attachmentRestorePlan) error
	orphanStageCleanup func(map[string]struct{}) error
	cleanupWarning     func(error)
	restoreMu          sync.Mutex
}

func NewBackupService(
	db *gorm.DB,
	accountRepo *repository.AccountRepository,
	categoryRepo *repository.CategoryRepository,
	transactionRepo *repository.TransactionRepository,
	budgetRepo *repository.BudgetRepository,
	reminderRepo *repository.ReminderRepository,
	lendingRepo *repository.LendingRepository,
	templateRepo *repository.TemplateRepository,
	notificationRepo *repository.NotificationRepository,
	tagRepo *repository.TagRepository,
	userRepo *repository.UserRepository,
	familyMemberRepo *repository.FamilyMemberRepository,
	aiReportRepo *repository.AIReportRepository,
	maxRestoreBytes ...int64,
) *BackupService {
	limit := defaultMaxBackupRestoreBytes
	if len(maxRestoreBytes) > 0 && maxRestoreBytes[0] > 0 {
		limit = maxRestoreBytes[0]
	}
	service := &BackupService{
		db:               db,
		accountRepo:      accountRepo,
		categoryRepo:     categoryRepo,
		transactionRepo:  transactionRepo,
		budgetRepo:       budgetRepo,
		reminderRepo:     reminderRepo,
		lendingRepo:      lendingRepo,
		templateRepo:     templateRepo,
		notificationRepo: notificationRepo,
		tagRepo:          tagRepo,
		userRepo:         userRepo,
		familyMemberRepo: familyMemberRepo,
		aiReportRepo:     aiReportRepo,
		maxRestoreBytes:  limit,
		dbTransaction:    func(callback func(*gorm.DB) error) error { return inventoryRestoreTransaction(db, callback) },
		attachmentCommit: func(plan *attachmentRestorePlan) error { return plan.commit() },
		cleanupWarning: func(err error) {
			log.Printf("Warning: attachment restore finalization: %v", err)
		},
	}
	service.attachmentRetry = service.retryCommittedAttachmentRestore
	service.orphanStageCleanup = service.cleanupOrphanAttachmentStages
	return service
}

func (s *BackupService) MaxRestoreBytes() int64 {
	if s == nil || s.maxRestoreBytes <= 0 {
		return defaultMaxBackupRestoreBytes
	}
	return s.maxRestoreBytes
}

// WithUploadService enables attachment content backup and restore. Keeping the
// upload service optional preserves compatibility for callers that only use
// the database portion of the backup service.
func (s *BackupService) WithUploadService(uploadService *UploadService) *BackupService {
	s.uploadService = uploadService
	return s
}

type FullBackupData struct {
	RecurringTransactions []model.RecurringTransaction `json:"recurring_transactions,omitempty"`

	BudgetRevisions      []model.BudgetRevision      `json:"-"`
	NetWorthDecisions    []model.NetWorthDecision    `json:"-"`
	Inventory            *inventoryBackupData        `json:"-"`
	DebtPlans            []model.DebtPlan            `json:"debt_plans,omitempty"`
	DebtOperations       []model.DebtOperation       `json:"debt_operations,omitempty"`
	DebtAllocations      []model.DebtAllocation      `json:"debt_allocations,omitempty"`
	RepaymentRequests    []model.RepaymentRequest    `json:"repayment_requests,omitempty"`
	Version              string                      `json:"version"`
	ExportedAt           time.Time                   `json:"exported_at"`
	SourceUserID         uint                        `json:"source_user_id,omitempty"`
	UserProfile          *UserProfileBackup          `json:"user_profile,omitempty"`
	Accounts             []model.Account             `json:"accounts"`
	Categories           []model.Category            `json:"categories"`
	Transactions         []model.Transaction         `json:"transactions"`
	Budgets              []model.Budget              `json:"budgets"`
	Reminders            []model.Reminder            `json:"reminders"`
	Lendings             []*model.Lending            `json:"lendings"`
	LendingRecords       []*model.LendingRecord      `json:"lending_records"`
	Templates            []model.QuickTemplate       `json:"templates"`
	Tags                 []model.Tag                 `json:"tags"`
	FamilyMembers        []model.FamilyMember        `json:"family_members"`
	AIReports            []model.AIReport            `json:"ai_reports"`
	AccountLogs          []model.AccountLog          `json:"account_logs"`
	NotificationLogs     []model.NotificationLog     `json:"notification_logs"`
	NotificationSettings *NotificationSettingsBackup `json:"notification_settings,omitempty"`
	// Attachments is nil when file data was not included (legacy backup or a
	// 2.3/2.4 null attachment value). A non-nil empty slice is authoritative and
	// means that the backed-up user directory was empty.
	Attachments []BackupAttachment `json:"attachments"`
}

type UserProfileBackup struct {
	Nickname string `json:"nickname"`
	Email    string `json:"email"`
	Avatar   string `json:"avatar"`
	Bio      string `json:"bio"`
}

func (s *BackupService) CreateBackup(userID uint) (*FullBackupData, error) {
	// Freeze uploads, attachment metadata updates, deletes and GC until the
	// database snapshot and file contents have both been captured. The barrier
	// is process-local, matching the supported single-writer deployment.
	releaseStorage := acquireAttachmentStorageWrite()
	defer releaseStorage()
	if !AttachmentStorageAvailable(userID) {
		return nil, ErrAttachmentRecoveryPending
	}

	var backup *FullBackupData
	err := withConsistentReadSnapshot(s.db, func(snapshot *gorm.DB) error {
		var err error
		backup, err = s.createBackupSnapshot(snapshot, userID)
		return err
	})
	if err != nil {
		return nil, err
	}
	return backup, nil
}

func (s *BackupService) createBackupSnapshot(snapshot *gorm.DB, userID uint) (*FullBackupData, error) {
	var accounts []model.Account
	if err := snapshot.Unscoped().Where("user_id = ?", userID).Find(&accounts).Error; err != nil {
		return nil, err
	}

	var categories []model.Category
	if err := snapshot.Unscoped().Where("user_id = ?", userID).Find(&categories).Error; err != nil {
		return nil, err
	}

	var transactions []model.Transaction
	if err := snapshot.Unscoped().Where("user_id = ?", userID).
		Order("transaction_date ASC, created_at ASC, id ASC").Find(&transactions).Error; err != nil {
		return nil, err
	}

	var budgets []model.Budget
	if err := snapshot.Unscoped().Where("user_id = ?", userID).Find(&budgets).Error; err != nil {
		return nil, err
	}

	var reminders []model.Reminder
	if err := snapshot.Unscoped().Where("user_id = ?", userID).Find(&reminders).Error; err != nil {
		return nil, err
	}

	var lendings []*model.Lending
	if err := snapshot.Unscoped().Where("user_id = ?", userID).Find(&lendings).Error; err != nil {
		return nil, err
	}

	var allLendingRecords []*model.LendingRecord
	if err := snapshot.Unscoped().Where("user_id = ?", userID).Find(&allLendingRecords).Error; err != nil {
		return nil, err
	}

	var recurring []model.RecurringTransaction
	if err := snapshot.Unscoped().Where("user_id = ?", userID).Find(&recurring).Error; err != nil {
		return nil, err
	}

	var templates []model.QuickTemplate
	if err := snapshot.Unscoped().Where("user_id = ?", userID).Find(&templates).Error; err != nil {
		return nil, err
	}

	var tags []model.Tag
	if err := snapshot.Unscoped().Where("user_id = ?", userID).Find(&tags).Error; err != nil {
		return nil, err
	}

	var familyMembers []model.FamilyMember
	if err := snapshot.Unscoped().Where("user_id = ?", userID).Find(&familyMembers).Error; err != nil {
		return nil, err
	}

	var aiReports []model.AIReport
	if err := snapshot.Unscoped().Where("user_id = ?", userID).Find(&aiReports).Error; err != nil {
		return nil, err
	}

	var repaymentRequests []model.RepaymentRequest
	if err := snapshot.Where("user_id = ?", userID).Order("created_at ASC").Find(&repaymentRequests).Error; err != nil {
		return nil, err
	}

	var accountLogs []model.AccountLog
	if err := snapshot.Where("user_id = ?", userID).Order("created_at ASC, id ASC").Find(&accountLogs).Error; err != nil {
		return nil, err
	}
	var notificationLogs []model.NotificationLog
	if err := snapshot.Where("user_id = ?", userID).Order("created_at ASC, id ASC").Find(&notificationLogs).Error; err != nil {
		return nil, err
	}

	notificationSettings, err := repository.NewNotificationRepository(snapshot).GetByUserID(userID)
	if err != nil {
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, err
		}
		notificationSettings = nil
	}

	// Get user profile
	var userProfile *UserProfileBackup
	if user, err := repository.NewUserRepository(snapshot).GetByID(userID); err == nil {
		userProfile = &UserProfileBackup{
			Nickname: user.Nickname,
			Email:    user.Email,
			Avatar:   user.Avatar,
			Bio:      user.Bio,
		}
	} else if !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}

	attachments, err := s.createBackupAttachments(userID)
	if err != nil {
		return nil, fmt.Errorf("backup attachments: %w", err)
	}
	backup := &FullBackupData{
		RecurringTransactions: recurring,

		RepaymentRequests:    repaymentRequests,
		Version:              currentBackupVersion,
		ExportedAt:           time.Now(),
		SourceUserID:         userID,
		UserProfile:          userProfile,
		Accounts:             accounts,
		Categories:           categories,
		Transactions:         transactions,
		Budgets:              budgets,
		Reminders:            reminders,
		Lendings:             lendings,
		LendingRecords:       allLendingRecords,
		Templates:            templates,
		Tags:                 tags,
		FamilyMembers:        familyMembers,
		AIReports:            aiReports,
		AccountLogs:          accountLogs,
		NotificationLogs:     notificationLogs,
		NotificationSettings: newNotificationSettingsBackup(notificationSettings),
		Attachments:          attachments,
	}
	if err := captureDebtBackup(snapshot, userID, backup); err != nil {
		return nil, err
	}
	if err := captureInventoryBackup(snapshot, userID, backup); err != nil {
		return nil, err
	}
	if err := captureBackup211Facts(snapshot, userID, backup); err != nil {
		return nil, err
	}
	if err := finalizeBackupImportDedup(backup); err != nil {
		return nil, err
	}
	if err := s.validateBackupExportAttachmentReferences(userID, backup); err != nil {
		return nil, fmt.Errorf("%w: %w", ErrBackupAttachmentIntegrity, err)
	}
	serialized, err := json.Marshal(backup)
	if err != nil {
		return nil, fmt.Errorf("serialize backup for size validation: %w", err)
	}
	if int64(len(serialized)) > s.MaxRestoreBytes() {
		return nil, ErrBackupFileTooLarge
	}
	// Keep creation and restore limits symmetric. Without this preflight a
	// sufficiently dense database could produce a backup that is below the
	// byte limit but is rejected by RestoreBackup's record-count guard.
	if _, err := preflightBackupJSON(serialized); err != nil {
		return nil, fmt.Errorf("validate generated backup: %w", err)
	}
	return backup, nil
}

func (s *BackupService) readRestoreFile(file *multipart.FileHeader) ([]byte, error) {
	if file == nil {
		return nil, ErrInvalidBackupFormat
	}
	limit := s.MaxRestoreBytes()
	if file.Size > limit {
		return nil, ErrBackupFileTooLarge
	}
	f, err := file.Open()
	if err != nil {
		return nil, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > limit {
		return nil, ErrBackupFileTooLarge
	}
	return data, nil
}

func (s *BackupService) RestoreBackup(userID uint, file *multipart.FileHeader) error {
	data, err := s.readRestoreFile(file)
	if err != nil {
		return restoreOutcome("not_committed", err)
	}
	s.restoreMu.Lock()
	defer s.restoreMu.Unlock()
	err = s.restoreBackupData(userID, data, nil)
	var outcome *RestoreOutcomeError
	if err != nil && !errors.As(err, &outcome) {
		return restoreOutcome("not_committed", err)
	}
	return err
}

func (s *BackupService) restoreBackupData(userID uint, data []byte, operation *restoreOperation) error {
	if _, err := preflightBackupJSON(data); err != nil {
		return err
	}

	var backup FullBackupData
	if err := json.Unmarshal(data, &backup); err != nil {
		return fmt.Errorf("%w: %v", ErrInvalidBackupFormat, err)
	}
	if err := normalizeBackupForRestore(&backup, userID); err != nil {
		return err
	}
	if err := s.rejectCrossUserBackupReferences(userID, &backup); err != nil {
		return err
	}
	if err := validateInventoryBackup(&backup); err != nil {
		return err
	}
	if err := validateDebtBackup(&backup); err != nil {
		return err
	}
	if err := s.rejectDebtBackupIDCollisions(userID, &backup); err != nil {
		return err
	}

	releaseStorage := acquireAttachmentStorageWrite()
	defer releaseStorage()
	if !AttachmentStorageAvailable(userID) {
		return restoreOutcome("not_committed", ErrAttachmentRecoveryPending)
	}
	if err := s.validateBackupAttachmentMetadataFiles(userID, &backup); err != nil {
		return err
	}

	attachmentPlan, err := s.prepareAttachmentRestore(userID, backup.Attachments)
	if err != nil {
		return err
	}

	dbTransaction := s.dbTransaction
	if dbTransaction == nil {
		dbTransaction = func(callback func(*gorm.DB) error) error { return inventoryRestoreTransaction(s.db, callback) }
	}
	restoreErr := dbTransaction(func(tx *gorm.DB) error {
		if _, err := repository.NewUserRepository(tx).GetByIDForUpdate(userID); err != nil {
			return err
		}
		if err := rejectBackup211IDCollisions(tx, userID, &backup); err != nil {
			return err
		}
		if err := restoreInventoryBackupTx(tx, userID, &backup); err != nil {
			return err
		}
		if err := s.clearUserDataTx(tx, userID); err != nil {
			return err
		}

		if backup.UserProfile != nil {
			if err := pinNotificationEmailRecipientBeforeProfileRestoreTx(tx, userID); err != nil {
				return err
			}
			if err := tx.Model(&model.User{}).Where("id = ?", userID).Updates(map[string]any{
				"nickname": backup.UserProfile.Nickname,
				"email":    backup.UserProfile.Email,
				"avatar":   backup.UserProfile.Avatar,
				"bio":      backup.UserProfile.Bio,
			}).Error; err != nil {
				return err
			}
		}

		for _, acc := range backup.Accounts {
			acc.UserID = userID
			if err := tx.Omit(clause.Associations).Create(&acc).Error; err != nil {
				return err
			}
		}

		for _, cat := range backup.Categories {
			cat.UserID = userID
			if err := tx.Omit(clause.Associations).Create(&cat).Error; err != nil {
				return err
			}
		}

		// GORM's Create substitutes non-zero schema defaults for zero values.
		// Preserve imported switches and zero-day reminder preferences explicitly;
		// UpdateColumn(s) avoids changing history timestamps and Unscoped includes
		// tombstones that were just restored.
		for _, member := range backup.FamilyMembers {
			member.UserID = userID
			isEnabled := member.IsEnabled
			if err := tx.Omit(clause.Associations).Create(&member).Error; err != nil {
				return err
			}
			if err := tx.Unscoped().Model(&member).UpdateColumn("is_enabled", isEnabled).Error; err != nil {
				return err
			}
		}

		for _, item := range backup.Transactions {
			item.UserID = userID
			if err := tx.Omit(clause.Associations).Create(&item).Error; err != nil {
				return err
			}
		}

		for _, budget := range backup.Budgets {
			budget.UserID = userID
			defaults := map[string]any{"is_active": budget.IsActive, "alert_threshold": budget.AlertThreshold, "period": budget.Period}
			if err := tx.Omit(clause.Associations).Create(&budget).Error; err != nil {
				return err
			}
			if err := tx.Unscoped().Model(&budget).UpdateColumns(defaults).Error; err != nil {
				return err
			}
		}

		for _, reminder := range backup.Reminders {
			reminder.UserID = userID
			defaults := map[string]any{"is_enabled": reminder.IsEnabled, "advance_days": reminder.AdvanceDays, "loan_type": reminder.LoanType}
			if err := tx.Omit(clause.Associations).Create(&reminder).Error; err != nil {
				return err
			}
			if err := tx.Unscoped().Model(&reminder).UpdateColumns(defaults).Error; err != nil {
				return err
			}
		}

		for _, lending := range backup.Lendings {
			lending.UserID = userID
			if err := tx.Omit(clause.Associations).Create(lending).Error; err != nil {
				return err
			}
		}

		for _, record := range backup.LendingRecords {
			record.UserID = userID
			if err := tx.Omit(clause.Associations).Create(record).Error; err != nil {
				return err
			}
		}

		for _, rule := range backup.RecurringTransactions {
			rule.UserID = userID
			active := rule.IsActive
			if err := tx.Omit(clause.Associations).Create(&rule).Error; err != nil {
				return err
			}
			// GORM applies default:true on insert even for an explicit false.
			if !active {
				if err := tx.Unscoped().Model(&rule).Where("user_id = ?", userID).UpdateColumn("is_active", false).Error; err != nil {
					return err
				}
			}
		}

		for _, template := range backup.Templates {
			template.UserID = userID
			if err := tx.Omit(clause.Associations).Create(&template).Error; err != nil {
				return err
			}
		}

		for _, tag := range backup.Tags {
			tag.UserID = userID
			if err := tx.Omit(clause.Associations).Create(&tag).Error; err != nil {
				return err
			}
		}

		for _, report := range backup.AIReports {
			report.UserID = userID
			if err := tx.Omit(clause.Associations).Create(&report).Error; err != nil {
				return err
			}
		}

		for _, request := range backup.RepaymentRequests {
			request.UserID = userID
			if err := tx.Create(&request).Error; err != nil {
				return err
			}
		}

		for _, accountLog := range backup.AccountLogs {
			accountLog.UserID = userID
			if err := tx.Omit(clause.Associations).Create(&accountLog).Error; err != nil {
				return err
			}
		}
		if err := restoreDebtBackupTx(tx, userID, &backup); err != nil {
			return err
		}
		if err := restoreBackup211FactsTx(tx, userID, &backup); err != nil {
			return err
		}

		for _, notificationLog := range backup.NotificationLogs {
			notificationLog.UserID = userID
			if err := tx.Omit(clause.Associations).Create(&notificationLog).Error; err != nil {
				return err
			}
		}

		if err := restoreNotificationSettingsTx(tx, userID, backup.NotificationSettings); err != nil {
			return err
		}

		if err := persistAttachmentRestoreMarkerTx(tx, attachmentPlan); err != nil {
			return err
		}

		if operation != nil {
			committed := *operation
			committed.Committed = true
			committed.Warnings = BackupImportDedupWarnings(&backup)
			if attachmentPlan != nil {
				marker := attachmentPlan.marker()
				committed.Attachment = &marker
			}
			if err := saveRestoreOperation(tx, userID, committed); err != nil {
				return err
			}
		}
		return nil
	})
	if restoreErr != nil {
		if attachmentPlan == nil {
			return restoreOutcome("unknown", restoreErr)
		}
		committed, markerErr := s.attachmentRestoreMarkerCommitted(attachmentPlan)
		if markerErr != nil {
			// The commit outcome is uncertain. Preserve the staged generation so
			// startup recovery can decide from the permanent database marker.
			markAttachmentRecoveryPending(userID)
			return restoreOutcome("unknown", fmt.Errorf("%w: %v", ErrAttachmentRecoveryPending, errors.Join(restoreErr, fmt.Errorf("verify attachment restore commit: %w", markerErr), attachmentPlan.close())))
		}
		if !committed {
			return errors.Join(restoreErr, attachmentPlan.rollback())
		}
		s.cleanupWarning(fmt.Errorf("database reported an error after committing attachment restore: %w", restoreErr))
	}
	if attachmentPlan != nil {
		if err := s.finalizeCommittedAttachmentRestore(attachmentPlan); err != nil {
			markAttachmentRecoveryPending(userID)
			return restoreOutcome("committed_pending", err)
		}
		if err := s.completeRestoreGeneration(userID, attachmentPlan.generation); err != nil {
			markAttachmentRecoveryPending(userID)
			return restoreOutcome("committed_pending", fmt.Errorf("%w: persist restore completion: %v", ErrAttachmentRecoveryPending, err))
		}
		clearAttachmentRecoveryPending(userID)
	}
	return nil
}

func (s *BackupService) finalizeCommittedAttachmentRestore(plan *attachmentRestorePlan) error {
	commitErr := s.attachmentCommit(plan)
	if commitErr == nil {
		return nil
	}
	commitErr = errors.Join(commitErr, plan.close())

	// A typed forward error (including rename/fsync/verification) is retried
	// immediately. Unknown injected errors are retried unless the desired
	// generation is already active, in which case they are cleanup-only.
	active, activeErr := s.attachmentRestoreGenerationActive(plan)
	if !errors.Is(commitErr, ErrAttachmentRecoveryPending) && active {
		s.cleanupWarning(fmt.Errorf("finalize committed attachment restore: %w", errors.Join(commitErr, activeErr)))
		return nil
	}

	retry := s.attachmentRetry
	if retry == nil {
		retry = s.retryCommittedAttachmentRestore
	}
	retryErr := retry(plan)
	if retryErr == nil {
		s.cleanupWarning(fmt.Errorf("attachment restore required an immediate forward retry: %w", commitErr))
		return nil
	}
	retryActive, retryActiveErr := s.attachmentRestoreGenerationActive(plan)
	if !errors.Is(retryErr, ErrAttachmentRecoveryPending) && retryActive {
		s.cleanupWarning(fmt.Errorf("finalize committed attachment restore after retry: %w", errors.Join(commitErr, retryErr)))
		return nil
	}
	return fmt.Errorf("%w: %v", ErrAttachmentRecoveryPending, errors.Join(commitErr, activeErr, retryErr, retryActiveErr))
}

func (s *BackupService) clearUserData(userID uint) {
	// Delete in reverse order of dependencies
	s.db.Where("user_id = ?", userID).Delete(&model.RepaymentRequest{})
	s.db.Unscoped().Where("user_id = ?", userID).Delete(&model.AccountLog{})
	s.db.Where("user_id = ?", userID).Delete(&model.NotificationLog{})
	s.transactionRepo.DeleteAllByUserID(userID)
	s.budgetRepo.DeleteAllByUserID(userID)
	s.lendingRepo.DeleteAllByUserID(userID)
	s.reminderRepo.DeleteAllByUserID(userID)
	s.db.Unscoped().Where("user_id = ?", userID).Delete(&model.RecurringTransaction{})
	s.templateRepo.DeleteAllByUserID(userID)
	s.tagRepo.DeleteAllByUserID(userID)
	s.db.Unscoped().Where("user_id = ?", userID).Delete(&model.FamilyMember{})
	s.db.Unscoped().Where("user_id = ?", userID).Delete(&model.AIReport{})
	s.categoryRepo.DeleteAllByUserID(userID)
	s.accountRepo.DeleteAllByUserID(userID)
}

func (s *BackupService) clearUserDataTx(tx *gorm.DB, userID uint) error {
	if err := clearBackup211FactsTx(tx, userID); err != nil {
		return err
	}
	for _, item := range []any{&model.DebtAllocation{}, &model.DebtOperation{}, &model.DebtPlan{}} {
		if err := tx.Where("user_id = ?", userID).Delete(item).Error; err != nil {
			return err
		}
	}
	if err := tx.Where("user_id = ?", userID).Delete(&model.RepaymentRequest{}).Error; err != nil {
		return err
	}
	if err := tx.Unscoped().Where("user_id = ?", userID).Delete(&model.AccountLog{}).Error; err != nil {
		return err
	}
	if err := tx.Where("user_id = ?", userID).Delete(&model.NotificationLog{}).Error; err != nil {
		return err
	}
	if err := tx.Unscoped().Where("user_id = ?", userID).Delete(&model.LendingRecord{}).Error; err != nil {
		return err
	}
	if err := tx.Unscoped().Where("user_id = ?", userID).Delete(&model.Budget{}).Error; err != nil {
		return err
	}
	if err := tx.Unscoped().Where("user_id = ?", userID).Delete(&model.Transaction{}).Error; err != nil {
		return err
	}
	if err := tx.Unscoped().Where("user_id = ?", userID).Delete(&model.Lending{}).Error; err != nil {
		return err
	}
	if err := tx.Unscoped().Where("user_id = ?", userID).Delete(&model.Reminder{}).Error; err != nil {
		return err
	}
	if err := tx.Unscoped().Where("user_id = ?", userID).Delete(&model.RecurringTransaction{}).Error; err != nil {
		return err
	}
	if err := tx.Unscoped().Where("user_id = ?", userID).Delete(&model.QuickTemplate{}).Error; err != nil {
		return err
	}
	if err := tx.Unscoped().Where("user_id = ?", userID).Delete(&model.Tag{}).Error; err != nil {
		return err
	}
	if err := tx.Unscoped().Where("user_id = ?", userID).Delete(&model.FamilyMember{}).Error; err != nil {
		return err
	}
	if err := tx.Unscoped().Where("user_id = ?", userID).Delete(&model.AIReport{}).Error; err != nil {
		return err
	}
	if err := tx.Unscoped().Where("user_id = ?", userID).Delete(&model.Category{}).Error; err != nil {
		return err
	}
	if err := tx.Unscoped().Where("user_id = ?", userID).Delete(&model.Account{}).Error; err != nil {
		return err
	}
	return nil
}
