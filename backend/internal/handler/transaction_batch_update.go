package handler

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"github.com/sky/personal-ledger/internal/middleware"
	"github.com/sky/personal-ledger/internal/service"
	"github.com/sky/personal-ledger/pkg/response"
)

func (h *TransactionHandler) BatchUpdate(c *gin.Context) {
	userID := middleware.GetUserID(c)
	if userID == 0 {
		response.Unauthorized(c, "authentication required")
		return
	}
	var req service.TransactionBatchUpdateRequest
	var items []json.RawMessage
	raw, err := io.ReadAll(http.MaxBytesReader(c.Writer, c.Request.Body, 128<<10))
	if err != nil || !utf8.Valid(raw) || !decodeExactObject(raw, map[string]any{
		"items": &items, "category_id": &req.CategoryID, "account_id": &req.AccountID, "tags": &req.Tags,
	}) || len(items) > 100 {
		response.BadRequest(c, "invalid batch update")
		return
	}
	for _, item := range items {
		var entry service.TransactionBatchUpdateItem
		if !decodeExactObject(item, map[string]any{"id": &entry.ID, "expected_revision": &entry.ExpectedRevision}) {
			response.BadRequest(c, "invalid batch item")
			return
		}
		req.Items = append(req.Items, entry)
	}
	updated, err := h.service.BatchUpdate(userID, req)
	switch {
	case err == nil:
		response.Success(c, gin.H{"updated": updated})
	case errors.Is(err, service.ErrTransactionNotFound):
		response.NotFound(c, "transaction not found")
	case errors.Is(err, service.ErrInvalidTransactionBatchUpdate), errors.Is(err, service.ErrTagNotFound):
		response.BadRequest(c, err.Error())
	case !handleTransactionRequestError(c, err):
		internalServerError(c, err, "failed to update transactions")
	}
}
