package handler

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"
	"github.com/sky/personal-ledger/internal/middleware"
	"github.com/sky/personal-ledger/internal/service"
	"github.com/sky/personal-ledger/pkg/response"
)

type TransactionImportHandler struct {
	service *service.TransactionImportService
}

func NewTransactionImportHandler(service *service.TransactionImportService) *TransactionImportHandler {
	return &TransactionImportHandler{service: service}
}

func (h *TransactionImportHandler) Preview(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, service.MaxTransactionImportFileBytes()+(1<<20))
	fileHeader, err := c.FormFile("file")
	if err != nil {
		if isMultipartBodyTooLarge(err) {
			response.Error(c, http.StatusRequestEntityTooLarge, 41301, "transaction import file is too large")
			return
		}
		response.BadRequest(c, "file is required")
		return
	}
	if fileHeader.Size > service.MaxTransactionImportFileBytes() {
		response.Error(c, http.StatusRequestEntityTooLarge, 41301, "transaction import file is too large")
		return
	}
	file, err := fileHeader.Open()
	if err != nil {
		internalServerError(c, err, "failed to read transaction import file")
		return
	}
	defer file.Close()

	if len(c.Request.MultipartForm.Value["account_id"]) > 1 {
		response.BadRequest(c, "请只选择一个导入账户")
		return
	}
	preview, err := h.service.Preview(middleware.GetUserID(c), fileHeader.Filename, file, c.PostForm("account_id"))
	if err != nil {
		h.respondError(c, nil, err)
		return
	}
	response.Success(c, preview)
}

func (h *TransactionImportHandler) Get(c *gin.Context) {
	preview, err := h.service.Get(middleware.GetUserID(c), c.Param("id"))
	if err != nil {
		h.respondError(c, nil, err)
		return
	}
	response.Success(c, preview)
}

func (h *TransactionImportHandler) Recent(c *gin.Context) {
	preview, err := h.service.Recent(middleware.GetUserID(c))
	if err != nil {
		h.respondError(c, nil, err)
		return
	}
	response.Success(c, preview)
}

func (h *TransactionImportHandler) List(c *gin.Context) {
	limit := 10
	if value := c.Query("limit"); value != "" {
		parsed, err := strconv.Atoi(value)
		if err != nil || parsed < 1 || parsed > 64 {
			response.BadRequest(c, "limit must be between 1 and 64")
			return
		}
		limit = parsed
	}
	previews, err := h.service.ListRecent(middleware.GetUserID(c), limit)
	if err != nil {
		h.respondError(c, nil, err)
		return
	}
	response.Success(c, gin.H{"list": previews})
}

func (h *TransactionImportHandler) Validate(c *gin.Context) {
	preview, err := h.service.Validate(middleware.GetUserID(c), c.Param("id"))
	if err != nil {
		h.respondError(c, preview, err)
		return
	}
	response.Success(c, preview)
}

func (h *TransactionImportHandler) Commit(c *gin.Context) {
	preview, err := h.service.Commit(middleware.GetUserID(c), c.Param("id"))
	if err != nil {
		h.respondError(c, preview, err)
		return
	}
	response.Success(c, preview)
}

func (h *TransactionImportHandler) Rollback(c *gin.Context) {
	preview, err := h.service.Rollback(middleware.GetUserID(c), c.Param("id"))
	if err != nil {
		h.respondError(c, preview, err)
		return
	}
	response.Success(c, preview)
}

func (h *TransactionImportHandler) respondError(c *gin.Context, preview *service.TransactionImportPreview, err error) {
	switch {
	case errors.Is(err, service.ErrTransactionImportDecision):
		response.Error(c, http.StatusUnprocessableEntity, 42213, err.Error())
	case errors.Is(err, service.ErrTransactionImportTooLarge):
		response.Error(c, http.StatusRequestEntityTooLarge, 41301, "transaction import file is too large")
	case errors.Is(err, service.ErrTransactionImportAccount):
		response.BadRequest(c, "请选择本人未归档的导入账户")
	case errors.Is(err, service.ErrTransactionImportFormat):
		response.Error(c, http.StatusUnprocessableEntity, 42210, "invalid transaction import format")
	case errors.Is(err, service.ErrTransactionImportRowsLimit):
		response.Error(c, http.StatusUnprocessableEntity, 42211, "transaction import exceeds 10000 rows")
	case errors.Is(err, service.ErrTransactionImportInvalidRows):
		c.JSON(http.StatusUnprocessableEntity, response.Response{
			Code: 42212, Message: "transaction import contains invalid rows", Data: preview,
		})
	case errors.Is(err, service.ErrTransactionImportExpired):
		response.Error(c, http.StatusGone, 41001, "transaction import session expired")
	case errors.Is(err, service.ErrTransactionImportNotFound):
		response.NotFound(c, "transaction import session not found")
	case errors.Is(err, service.ErrTransactionImportChanged):
		response.Error(c, http.StatusConflict, 40924, err.Error())
	case errors.Is(err, service.ErrTransactionImportState):
		response.Error(c, http.StatusConflict, 40902, "transaction import state conflict")
	default:
		internalServerError(c, err, "transaction import operation failed")
	}
}

func (h *TransactionImportHandler) Reconciliation(c *gin.Context) {
	offset, offsetErr := strconv.Atoi(c.DefaultQuery("offset", "0"))
	limit, limitErr := strconv.Atoi(c.DefaultQuery("limit", "40"))
	if offsetErr != nil || limitErr != nil || offset < 0 || limit < 1 || limit > 100 || len(c.QueryArray("limit")) > 1 || len(c.QueryArray("offset")) > 1 {
		response.BadRequest(c, "offset must be nonnegative and limit must be between 1 and 100")
		return
	}
	page, err := h.service.Reconciliation(middleware.GetUserID(c), c.Param("id"), offset, limit)
	if err != nil {
		h.reconciliationError(c, nil, err)
		return
	}
	response.Success(c, page)
}

func (h *TransactionImportHandler) CommitReconciliation(c *gin.Context) {
	// Enough for 10,000 link decisions with UUIDs, including whitespace.
	body, err := io.ReadAll(http.MaxBytesReader(c.Writer, c.Request.Body, 2<<20))
	if err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			response.Error(c, http.StatusRequestEntityTooLarge, 41301, "reconciliation request too large")
			return
		}
		response.BadRequest(c, "invalid reconciliation request")
		return
	}
	var input service.TransactionImportReconciliationRequest
	decoder := json.NewDecoder(bytes.NewReader(body))
	decoder.DisallowUnknownFields()
	if !validReconciliationObject(json.NewDecoder(bytes.NewReader(body)), false) || decoder.Decode(&input) != nil || decoder.Decode(new(any)) != io.EOF {
		response.BadRequest(c, "invalid reconciliation request")
		return
	}
	result, err := h.service.CommitReconciliation(middleware.GetUserID(c), c.Param("id"), input)
	if err != nil {
		h.reconciliationError(c, result, err)
		return
	}
	response.Success(c, result)
}

func (h *TransactionImportHandler) reconciliationError(c *gin.Context, preview *service.TransactionImportPreview, err error) {
	if errors.Is(err, service.ErrTransactionImportExpired) || errors.Is(err, service.ErrTransactionImportState) {
		response.Error(c, http.StatusConflict, 40902, "账单或交易已变更，请重新读取后核对")
		return
	}
	h.respondError(c, preview, err)
}

// Reject ambiguous duplicate fields before encoding/json can silently replace
// a choice, and bound array growth before allocating the typed decision slice.
func validReconciliationObject(d *json.Decoder, decision bool) bool {
	start, err := d.Token()
	if err != nil || start != json.Delim('{') {
		return false
	}
	seen := map[string]bool{}
	for d.More() {
		key, err := d.Token()
		field, ok := key.(string)
		if err != nil || !ok || seen[field] {
			return false
		}
		seen[field] = true
		value, err := d.Token()
		if err != nil {
			return false
		}
		switch {
		case !decision && field == "decisions":
			if value != json.Delim('[') {
				return false
			}
			for n := 0; d.More(); n++ {
				if n >= 10000 || !validReconciliationObject(d, true) {
					return false
				}
			}
			if end, err := d.Token(); err != nil || end != json.Delim(']') {
				return false
			}
		case !decision && field == "revision", decision && (field == "transaction_id" || field == "action"):
			if text, ok := value.(string); !ok || text == "" {
				return false
			}
		case decision && field == "row":
			if _, ok := value.(float64); !ok {
				return false
			}
		default:
			return false
		}
	}
	end, err := d.Token()
	return err == nil && end == json.Delim('}')
}
