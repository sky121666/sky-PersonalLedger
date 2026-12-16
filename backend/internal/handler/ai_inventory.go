package handler

import (
	"errors"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/sky/personal-ledger/internal/middleware"
	"github.com/sky/personal-ledger/internal/service"
	"github.com/sky/personal-ledger/pkg/response"
)

func (h *AIHandler) RecognizeInventory(c *gin.Context) {
	if middleware.GetUserID(c) == 0 {
		response.Unauthorized(c, "请先登录")
		return
	}
	if !takeQuickEntrySlot(c) {
		return
	}
	defer func() { <-quickEntrySlots }()
	var req service.InventoryRecognizeInput
	fields := map[string]any{
		"provider_id": &req.ProviderID,
		"text":        &req.Text, "image_data_url": &req.ImageDataURL,
		"expected_provider_updated_at": &req.ExpectedProviderUpdatedAt,
	}
	if !quickEntryBody(c, middleware.QuickEntryBodyLimit, fields) {
		return
	}
	// Require exactly one source, even if one of the two values is empty.
	if fields["provider_id"] != nil || strings.TrimSpace(req.ProviderID) == "" || (fields["text"] == nil) == (fields["image_data_url"] == nil) {
		response.BadRequest(c, "请选择一张图片或一段文字")
		return
	}
	result, err := h.providerService.RecognizeInventory(c.Request.Context(), middleware.GetUserID(c), req)
	if err != nil {
		switch {
		case errors.Is(err, service.ErrReceiptInput):
			response.BadRequest(c, "请使用单件物品文字或 4 MiB 以内的 JPEG、PNG 图片")
		case errors.Is(err, service.ErrReceiptResult):
			response.Error(c, http.StatusUnprocessableEntity, 42201, "未识别出单件物品，请核对包装或手动录入")
		case errors.Is(err, service.ErrAIProviderNotFound), errors.Is(err, service.ErrReceiptProviderChanged), errors.Is(err, service.ErrReceiptProvider):
			quickEntryError(c, err)
		default:
			response.Error(c, http.StatusInternalServerError, 50000, "暂时无法核对物品，请稍后重试")
		}
		return
	}
	response.Success(c, result)
}
