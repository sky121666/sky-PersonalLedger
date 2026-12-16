package handler

import (
	"errors"
	"io"
	"net/http"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"github.com/sky/personal-ledger/internal/middleware"
	"github.com/sky/personal-ledger/internal/service"
	"github.com/sky/personal-ledger/pkg/response"
)

// Bound both the transient image buffers and concurrent calls to a paid model.
var quickEntrySlots = make(chan struct{}, 2)

func quickEntryBody(c *gin.Context, limit int64, fields map[string]any) bool {
	if middleware.GetUserID(c) == 0 {
		response.Unauthorized(c, "请先登录")
		return false
	}
	raw, err := io.ReadAll(http.MaxBytesReader(c.Writer, c.Request.Body, limit))
	var tooLarge *http.MaxBytesError
	if errors.As(err, &tooLarge) {
		response.Error(c, http.StatusRequestEntityTooLarge, 41300, "内容过大，请使用 4 MiB 以内的图片")
		return false
	}
	if err != nil || !utf8.Valid(raw) || !decodeExactObject(raw, fields) {
		response.BadRequest(c, "请检查识别请求")
		return false
	}
	return true
}

func takeQuickEntrySlot(c *gin.Context) bool {
	select {
	case quickEntrySlots <- struct{}{}:
		return true
	default:
		response.Error(c, http.StatusTooManyRequests, 42900, "正在识别其他账单，请稍后重试")
		return false
	}
}

func (h *AIHandler) ProbeQuickEntry(c *gin.Context) {
	var provider, kind string
	if !quickEntryBody(c, 8192, map[string]any{"provider_id": &provider, "kind": &kind}) || !takeQuickEntrySlot(c) {
		return
	}
	defer func() { <-quickEntrySlots }()
	model, supported, err := h.providerService.ProbeReceipt(c.Request.Context(), middleware.GetUserID(c), provider, kind)
	if err != nil {
		quickEntryError(c, err)
		return
	}
	response.Success(c, gin.H{"model": model, "kind": kind, "supported": supported})
}

func (h *AIHandler) RecognizeQuickEntry(c *gin.Context) {
	if middleware.GetUserID(c) == 0 {
		response.Unauthorized(c, "请先登录")
		return
	}
	if !takeQuickEntrySlot(c) {
		return
	}
	defer func() { <-quickEntrySlots }()
	var req service.QuickEntryInput
	fields := map[string]any{
		"provider_id": &req.ProviderID, "account_id": &req.AccountID,
		"text": &req.Text, "image_data_url": &req.ImageDataURL,
		"expected_provider_updated_at": &req.ExpectedProviderUpdatedAt,
	}
	if !quickEntryBody(c, middleware.QuickEntryBodyLimit, fields) {
		return
	}
	// Require exactly one source, even if one of the two values is empty.
	if fields["provider_id"] != nil || fields["account_id"] != nil || (fields["text"] == nil) == (fields["image_data_url"] == nil) {
		response.BadRequest(c, "请选择一张图片或一段文字")
		return
	}
	result, err := h.providerService.RecognizeQuickEntry(c.Request.Context(), middleware.GetUserID(c), req)
	if err != nil {
		quickEntryError(c, err)
		return
	}
	response.Success(c, result)
}

func quickEntryError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, service.ErrReceiptInput):
		response.BadRequest(c, "请使用单笔账单文字，或 4 MiB 以内的 JPEG、PNG 图片")
	case errors.Is(err, service.ErrAccountNotFound):
		response.NotFound(c, "请选择可用的记账账户")
	case errors.Is(err, service.ErrAIProviderNotFound):
		response.NotFound(c, "请选择已启用的模型")
	case errors.Is(err, service.ErrReceiptResult):
		response.Error(c, http.StatusUnprocessableEntity, 42201, "未识别出单笔人民币收支，请核对账单或手动记账")
	case errors.Is(err, service.ErrReceiptProviderChanged):
		response.Error(c, http.StatusConflict, 40923, "AI 服务已更改，请重新打开并确认模型")
	case errors.Is(err, service.ErrReceiptProvider):
		response.Error(c, http.StatusBadGateway, 50201, "模型未完成识别，请检查模型能力与连接")
	default:
		response.Error(c, http.StatusInternalServerError, 50000, "暂时无法核对账单，请稍后重试")
	}
}
