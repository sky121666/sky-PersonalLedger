package handler

import (
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/middleware"
	"github.com/sky/personal-ledger/internal/service"
	"github.com/sky/personal-ledger/pkg/response"
)

type BackupHandler struct {
	backupService   *service.BackupService
	backupScheduler *service.BackupScheduler
}

func NewBackupHandler(backupService *service.BackupService, backupScheduler *service.BackupScheduler) *BackupHandler {
	return &BackupHandler{backupService: backupService, backupScheduler: backupScheduler}
}

func (h *BackupHandler) Create(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
	c.Header("Pragma", "no-cache")
	userID := middleware.GetUserID(c)

	backup, err := h.backupService.CreateBackup(userID)
	if err != nil {
		if errors.Is(err, service.ErrBackupAttachmentIntegrity) {
			response.Error(c, http.StatusConflict, 40905, "备份附件不完整，请先核对缺失附件；未生成备份")
			return
		}
		if errors.Is(err, service.ErrAttachmentRecoveryPending) {
			response.Error(c, http.StatusServiceUnavailable, 50302, "attachment recovery is pending")
			return
		}
		if message, limited := backupLimitMessage(err); limited {
			response.Error(c, http.StatusRequestEntityTooLarge, 41300, message)
			return
		}
		internalServerError(c, err, "failed to create backup")
		return
	}

	filename := fmt.Sprintf("backup_%s.json", time.Now().Format("20060102_150405"))
	c.Header("Content-Type", "application/json; charset=utf-8")
	setAttachmentHeader(c, filename)
	c.JSON(200, backup)
}

func (h *BackupHandler) Restore(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
	userID := middleware.GetUserID(c)
	operationID := c.GetHeader("X-Restore-Operation-ID")
	if operationID == "" {
		operationID = uuid.NewString()
	} // legacy clients remain accepted
	parsed, parseErr := uuid.Parse(operationID)
	if parseErr != nil || parsed.String() != operationID {
		response.BadRequest(c, "恢复操作标识无效")
		return
	}
	maxFileSize := h.backupService.MaxRestoreBytes()
	// Include bounded multipart overhead while keeping the actual file limit in
	// the service as a second, format-independent line of defense.
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxFileSize+(1<<20))

	file, err := c.FormFile("file")
	if err != nil {
		result, rejectErr := h.backupService.RejectRestoreOperation(userID, operationID)
		if rejectErr != nil || result.State == "unknown" {
			c.JSON(503, response.Response{Code: 50304, Message: "暂时无法确认本次恢复结果，请先核对结果", Data: result})
			return
		}
		status, code, message := 400, 40000, "请选择完整的备份文件"
		var maxBytesErr *http.MaxBytesError
		if errors.As(err, &maxBytesErr) {
			status, code, message = 413, 41300, backupUploadTooLargeMessage
		}
		if result.State == "completed" {
			status, code, message = 409, 40921, "该操作此前已恢复完成，本次上传未再次执行；请核对原操作结果"
		}
		if result.State == "committed_pending" {
			status, code, message = 503, 50302, "账本已恢复，附件尚待恢复；请勿重复恢复备份"
		}
		c.JSON(status, response.Response{Code: code, Message: message, Data: result})
		return
	}

	var preRestoreBackup *service.BackupFileInfo
	before := func() error {
		if h.backupScheduler == nil {
			return nil
		}
		var err error
		preRestoreBackup, err = h.backupScheduler.CreatePreRestoreBackup(userID)
		return err
	}
	result, err := h.backupService.RestoreBackupOperation(userID, file, operationID, before)
	if err != nil {
		status, code, message := http.StatusInternalServerError, 50001, "恢复未完成，请核对本次恢复结果"
		limitMessage, limited := backupLimitMessage(err)
		switch {
		case errors.Is(err, service.ErrRestoreOperationID):
			status, code, message = 400, 40000, "恢复操作标识无效"
		case errors.Is(err, service.ErrRestoreOperationConflict):
			status, code, message = 409, 40920, "该恢复操作已使用其他备份文件，请核对原操作结果"
		case result.State == "completed":
			status, code, message = 409, 40921, "该操作此前已恢复完成，本次上传未再次执行；请核对原操作结果"
		case result.State == "committed_pending":
			status, code, message = 503, 50302, "账本已恢复，附件尚待恢复；请勿重复恢复备份"
		case result.State == "unknown":
			status, code, message = 503, 50304, "恢复结果尚未确认，请先核对结果，不要重复提交"
		case errors.Is(err, service.ErrPreRestoreBackup):
			message = "failed to create pre-restore backup"
		case errors.Is(err, service.ErrAttachmentRecoveryPending):
			status, code, message = 503, 50303, "上次附件恢复尚未完成，本次恢复未执行"
		case limited:
			status, code, message = 413, 41300, limitMessage
		case errors.Is(err, service.ErrInvalidBackupFormat):
			status, code, message = 400, 40000, service.ErrInvalidBackupFormat.Error()
		case errors.Is(err, service.ErrInvalidBackupData):
			status, code, message = 400, 40000, service.ErrInvalidBackupData.Error()
		}
		c.JSON(status, response.Response{Code: code, Message: message, Data: result})
		return
	}
	payload := gin.H{"message": "restore successful", "operation_id": result.OperationID, "state": result.State, "warnings": result.Warnings}
	if preRestoreBackup != nil {
		payload["pre_restore_backup"] = preRestoreBackup
	}
	response.Success(c, payload)
}

func (h *BackupHandler) RestoreStatus(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
	result, err := h.backupService.RestoreStatus(middleware.GetUserID(c), c.Param("operationID"))
	respondRestoreStatus(c, result, err)
}

// This is an explicit reservation, never a rollback. The restore service
// serializes it with uploads, returning the actual outcome if the upload won.
func (h *BackupHandler) CancelRestoreOperation(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
	if c.Request.ContentLength != 0 {
		response.BadRequest(c, "终止恢复无需上传文件")
		return
	}
	result, err := h.backupService.RejectRestoreOperation(middleware.GetUserID(c), c.Param("operationID"))
	respondRestoreStatus(c, result, err)
}

func respondRestoreStatus(c *gin.Context, result service.RestoreResult, err error) {
	if errors.Is(err, service.ErrRestoreOperationID) {
		response.BadRequest(c, "恢复操作标识无效")
		return
	}
	if err != nil {
		response.Error(c, 503, 50304, "暂时无法核对恢复结果，请稍后再试")
		return
	}
	response.Success(c, result)
}

const backupUploadTooLargeMessage = "backup file exceeds restore size limit"
const backupRecordLimitExceededMessage = "backup record limit exceeded"

func backupLimitMessage(err error) (string, bool) {
	if errors.Is(err, service.ErrBackupFileTooLarge) {
		return backupUploadTooLargeMessage, true
	}
	if errors.Is(err, service.ErrBackupRecordLimitExceeded) {
		return backupRecordLimitExceededMessage, true
	}
	return "", false
}

func (h *BackupHandler) GetAutoBackupSettings(c *gin.Context) {
	settings, err := h.backupScheduler.GetSettings()
	if err != nil {
		internalServerError(c, err, "failed to load backup settings")
		return
	}
	response.Success(c, settings)
}

type UpdateAutoBackupRequest struct {
	Enabled    bool   `json:"enabled"`
	Frequency  string `json:"frequency"`
	Hour       int    `json:"hour"`
	MaxBackups int    `json:"max_backups"`
}

func (h *BackupHandler) UpdateAutoBackupSettings(c *gin.Context) {
	var req UpdateAutoBackupRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "invalid request")
		return
	}

	settings := &service.AutoBackupSettings{
		Enabled:    req.Enabled,
		Frequency:  req.Frequency,
		Hour:       req.Hour,
		MaxBackups: req.MaxBackups,
	}

	if err := h.backupScheduler.SaveSettings(settings); err != nil {
		if errors.Is(err, service.ErrAutoBackupSettingsInvalid) {
			response.BadRequest(c, err.Error())
			return
		}
		internalServerError(c, err, "failed to save backup settings")
		return
	}

	response.Success(c, settings)
}

func (h *BackupHandler) TriggerAutoBackup(c *gin.Context) {
	if err := h.backupScheduler.TriggerBackup(); err != nil {
		internalServerError(c, err, "failed to trigger backup")
		return
	}
	response.Success(c, gin.H{"message": "backup triggered"})
}

func (h *BackupHandler) ListAutoBackups(c *gin.Context) {
	files, err := h.backupScheduler.ListBackups()
	if err != nil {
		internalServerError(c, err, "failed to list backups")
		return
	}
	response.Success(c, gin.H{"files": files})
}
