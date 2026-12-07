package handler

import (
	"errors"
	"io"
	"net/http"
	"time"

	"github.com/sky/personal-ledger/internal/middleware"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/repository"
	"github.com/sky/personal-ledger/internal/service"
	"github.com/sky/personal-ledger/pkg/response"

	"github.com/gin-gonic/gin"
)

type TransactionHandler struct {
	service *service.TransactionService
}

type transactionDetailResponse struct {
	*model.Transaction
	EditVersion string `json:"edit_version"`
}

func transactionDetail(tx *model.Transaction) transactionDetailResponse {
	return transactionDetailResponse{Transaction: tx, EditVersion: service.TransactionEditVersion(tx)}
}

func NewTransactionHandler(s *service.TransactionService) *TransactionHandler {
	return &TransactionHandler{service: s}
}

func (h *TransactionHandler) List(c *gin.Context) {
	userID := middleware.GetUserID(c)

	// A repeated scalar filter is ambiguous; never silently select the first.
	for key, values := range c.Request.URL.Query() {
		switch key {
		case "scope", "type", "account_id", "category_id", "member_id", "unassigned_member", "uncategorized", "tag_name", "with_summary", "include_system", "start_date", "end_date", "keyword", "min_amount", "max_amount", "page", "page_size":
			if len(values) != 1 {
				response.BadRequest(c, "重复的筛选条件")
				return
			}
		}
	}
	var req service.ListTransactionRequest
	if err := c.ShouldBindQuery(&req); err != nil {
		response.BadRequest(c, err.Error())
		return
	}

	result, err := h.service.ListWithContext(c.Request.Context(), userID, req)
	if err != nil {
		if handleTransactionRequestError(c, err) {
			return
		}
		internalServerError(c, err, "failed to list transactions")
		return
	}

	response.Success(c, result)
}

func (h *TransactionHandler) Create(c *gin.Context) {
	userID := middleware.GetUserID(c)

	var req service.CreateTransactionRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "invalid request")
		return
	}

	tx, err := h.service.Create(userID, req)
	if err != nil {
		if handleTransactionRequestError(c, err) {
			return
		}
		internalServerError(c, err, "failed to create transaction")
		return
	}

	response.Created(c, transactionDetail(tx))
}

func (h *TransactionHandler) GetByID(c *gin.Context) {
	userID := middleware.GetUserID(c)
	id := c.Param("id")

	tx, err := h.service.GetByID(id, userID)
	if err != nil {
		if errors.Is(err, service.ErrTransactionNotFound) {
			response.NotFound(c, "transaction not found")
			return
		}
		internalServerError(c, err, "failed to load transaction")
		return
	}

	response.Success(c, transactionDetail(tx))
}

func (h *TransactionHandler) Update(c *gin.Context) {
	userID := middleware.GetUserID(c)
	id := c.Param("id")

	var req service.CreateTransactionRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "invalid request")
		return
	}

	// Legacy clients without expected_revision fail safely with 428. Only
	// in-process service callers retain the optional-revision compatibility path.
	tx, err := h.service.UpdateWithRevision(id, userID, req)
	if err != nil {
		if handleTransactionRequestError(c, err) {
			return
		}
		if errors.Is(err, service.ErrTransactionNotFound) {
			response.NotFound(c, "transaction not found")
			return
		}
		internalServerError(c, err, "failed to update transaction")
		return
	}

	response.Success(c, transactionDetail(tx))
}

func (h *TransactionHandler) UpdateAttachments(c *gin.Context) {
	userID := middleware.GetUserID(c)
	id := c.Param("id")

	var req service.UpdateTransactionAttachmentsRequest
	if err := c.ShouldBindJSON(&req); err != nil || req.Images == nil {
		response.BadRequest(c, "invalid request")
		return
	}

	tx, err := h.service.UpdateAttachments(id, userID, req)
	if err != nil {
		if handleTransactionRequestError(c, err) {
			return
		}
		if errors.Is(err, service.ErrTransactionNotFound) {
			response.NotFound(c, "transaction not found")
			return
		}
		internalServerError(c, err, "failed to update transaction attachments")
		return
	}

	response.Success(c, transactionDetail(tx))
}

func (h *TransactionHandler) Delete(c *gin.Context) {
	userID := middleware.GetUserID(c)
	id := c.Param("id")

	var req struct {
		ExpectedRevision string `json:"expected_revision"`
	}
	if err := c.ShouldBindJSON(&req); err != nil && !errors.Is(err, io.EOF) {
		response.BadRequest(c, "invalid request")
		return
	}

	if err := h.service.DeleteWithRevision(id, userID, req.ExpectedRevision); err != nil {
		if handleTransactionDeleteConfirmationError(c, err) {
			return
		}
		if errors.Is(err, service.ErrReminderRollbackUnverified) {
			response.Error(c, http.StatusConflict, 40909, "无法核实原还款账户或实际本金变动，请先核对历史记录；本次未撤销")
			return
		}
		if errors.Is(err, service.ErrTransactionNotFound) {
			response.NotFound(c, "transaction not found")
			return
		}
		if errors.Is(err, service.ErrSystemTransactionImmutable) {
			response.BadRequest(c, "system transaction cannot be changed directly")
			return
		}
		if errors.Is(err, service.ErrLendingInitialHasRepayments) {
			response.Error(c, http.StatusConflict, 40906, "该借贷仍有还款记录或已还款金额，不能删除初始流水。请先单独撤销还款；无还款流水或数据异常时请先核对。")
			return
		}
		internalServerError(c, err, "failed to delete transaction")
		return
	}

	response.Success(c, nil)
}

type BatchDeleteRequest struct {
	IDs               []string          `json:"ids" binding:"required"`
	ExpectedRevisions map[string]string `json:"expected_revisions"`
}

func (h *TransactionHandler) BatchDelete(c *gin.Context) {
	userID := middleware.GetUserID(c)

	var req BatchDeleteRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "invalid request")
		return
	}

	if err := h.service.DeleteBatchWithRevisions(req.IDs, userID, req.ExpectedRevisions); err != nil {
		if handleTransactionDeleteConfirmationError(c, err) {
			return
		}
		if errors.Is(err, service.ErrReminderRollbackUnverified) {
			response.Error(c, http.StatusConflict, 40909, "无法核实原还款账户或实际本金变动，请先核对历史记录；本批次未撤销")
			return
		}
		if errors.Is(err, service.ErrTransactionNotFound) {
			response.NotFound(c, "transaction not found")
			return
		}
		if errors.Is(err, service.ErrSystemTransactionImmutable) {
			response.BadRequest(c, "system transaction cannot be changed directly")
			return
		}
		if errors.Is(err, service.ErrLendingInitialHasRepayments) {
			response.Error(c, http.StatusConflict, 40906, "该借贷仍有还款记录或已还款金额，不能删除初始流水。请先单独撤销还款；无还款流水或数据异常时请先核对。")
			return
		}
		internalServerError(c, err, "failed to delete transactions")
		return
	}

	response.Success(c, nil)
}

func handleTransactionDeleteConfirmationError(c *gin.Context, err error) bool {
	switch {
	case errors.Is(err, service.ErrTransactionRevisionRequired):
		response.Error(c, http.StatusPreconditionRequired, 42801, "缺少删除确认版本，本次未删除；请重新读取交易并核对后确认，旧客户端请先升级。")
	case errors.Is(err, service.ErrTransactionEditConflict):
		response.Error(c, http.StatusConflict, 40914, "交易已变化，本次未删除任何记录；请刷新核对最新金额和附件后重新确认。")
	case errors.Is(err, service.ErrInvalidTransactionDeleteRequest):
		response.BadRequest(c, "删除确认与所选交易不匹配，请重新选择并核对。")
	case errors.Is(err, service.ErrManagedTransactionImmutable):
		response.BadRequest(c, "managed transaction cannot be deleted directly")
	default:
		return false
	}
	return true
}

func (h *TransactionHandler) Export(c *gin.Context) {
	userID := middleware.GetUserID(c)
	format := c.DefaultQuery("format", "csv")
	startDate := c.Query("start_date")
	endDate := c.Query("end_date")

	start, err := parseTransactionExportDate(startDate)
	if err != nil {
		response.BadRequest(c, "invalid start date")
		return
	}
	end, err := parseTransactionExportDate(endDate)
	if err != nil {
		response.BadRequest(c, "invalid end date")
		return
	}
	if end != nil {
		endOfDay := end.AddDate(0, 0, 1).Add(-time.Nanosecond)
		end = &endOfDay
	}

	if format == "json" {
		transactions, err := h.service.ExportWithContext(c.Request.Context(), userID, start, end)
		if err != nil {
			internalServerError(c, err, "failed to export transactions")
			return
		}
		response.Success(c, transactions)
		return
	}

	sendCSVExport(c, func(output io.Writer) error {
		return h.service.WriteExportCSV(c.Request.Context(), userID, start, end, output)
	})
}

func handleTransactionRequestError(c *gin.Context, err error) bool {
	switch {
	case errors.Is(err, service.ErrTransactionRevisionRequired):
		response.Error(c, http.StatusPreconditionRequired, 42801, "缺少编辑版本，请重新读取交易详情后提交 expected_revision；旧客户端需升级后才能编辑")
	case errors.Is(err, service.ErrTransactionEditConflict):
		response.Error(c, http.StatusConflict, 40914, "交易已变化，本次未保存；请保留草稿并重新读取最新交易")
	case errors.Is(err, service.ErrInvalidTransactionFilter):
		response.BadRequest(c, err.Error())
	case errors.Is(err, repository.ErrTransactionTagFilterUnavailable):
		response.Error(c, http.StatusUnprocessableEntity, 42206, err.Error())
	case errors.Is(err, service.ErrTransactionIdempotencyConflict):
		response.Error(c, http.StatusConflict, 40903, err.Error())
	case errors.Is(err, service.ErrTransactionRequestUnavailable):
		response.Error(c, http.StatusConflict, 40913, err.Error())
	case errors.Is(err, service.ErrInvalidIdempotencyKey):
		response.BadRequest(c, err.Error())
	case errors.Is(err, service.ErrManagedDebt), errors.Is(err, service.ErrDebtReconciliation),
		errors.Is(err, service.ErrDebtDependency):
		debtResponseError(c, err)
	case errors.Is(err, service.ErrSameAccount):
		response.BadRequest(c, "source and target account must be different")
	case errors.Is(err, service.ErrAccountNotFound):
		response.BadRequest(c, "account not found")
	case errors.Is(err, service.ErrCategoryNotFound):
		response.BadRequest(c, "category not found")
	case errors.Is(err, service.ErrCategoryTypeMismatch):
		response.BadRequest(c, "category type does not match transaction type")
	case errors.Is(err, service.ErrInvalidTransactionAmount):
		response.BadRequest(c, "amount must be greater than zero")
	case errors.Is(err, service.ErrInvalidTransactionType):
		response.BadRequest(c, "invalid transaction type")
	case errors.Is(err, service.ErrFamilyMemberNotFound):
		response.BadRequest(c, "family member not found")
	case errors.Is(err, service.ErrManagedTransactionImmutable):
		response.BadRequest(c, "managed transaction cannot be updated directly")
	case errors.Is(err, service.ErrSystemTransactionImmutable):
		response.BadRequest(c, "system transaction cannot be changed directly")
	case errors.Is(err, service.ErrInvalidTransactionImages):
		response.BadRequest(c, "invalid transaction images")
	case errors.Is(err, service.ErrCreateTransactionImages):
		response.BadRequest(c, "create the transaction before adding attachments")
	case errors.Is(err, service.ErrTransactionAttachmentScope):
		response.Forbidden(c, "attachment path does not belong to transaction")
	case errors.Is(err, service.ErrAttachmentFileUnavailable):
		response.Error(c, http.StatusUnprocessableEntity, 42205, "attachment file is unavailable")
	case errors.Is(err, service.ErrAttachmentRecoveryPending):
		response.Error(c, http.StatusServiceUnavailable, 50302, "attachment recovery is pending")
	case isTransactionDateParseError(err):
		response.BadRequest(c, "invalid transaction date")
	default:
		return false
	}
	return true
}

func isTransactionDateParseError(err error) bool {
	var parseErr *time.ParseError
	return errors.As(err, &parseErr)
}

func parseTransactionExportDate(value string) (*time.Time, error) {
	if value == "" {
		return nil, nil
	}
	t, err := time.ParseInLocation("2006-01-02", value, time.Local)
	if err != nil {
		return nil, err
	}
	return &t, nil
}
