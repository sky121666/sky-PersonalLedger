package handler

import (
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/sky/personal-ledger/internal/middleware"
	"github.com/sky/personal-ledger/internal/service"
	"github.com/sky/personal-ledger/pkg/response"
)

func (h *AIHandler) SetMerchantPreference(c *gin.Context) {
	var req service.MerchantPreference
	fields := map[string]any{"action": &req.Action, "merchant": &req.Merchant, "type": &req.Type, "account_id": &req.AccountID, "category_id": &req.CategoryID}
	if !quickEntryBody(c, 4096, fields) {
		return
	}
	if req.Action == "forget" && (fields["account_id"] == nil || fields["category_id"] == nil) {
		response.BadRequest(c, "请检查商户偏好请求")
		return
	}
	err := h.providerService.SetMerchantPreference(c.Request.Context(), middleware.GetUserID(c), req)
	if errors.Is(err, service.ErrMerchantPreference) {
		response.BadRequest(c, "请核对商户、账户和分类")
		return
	}
	if err != nil {
		response.Error(c, http.StatusInternalServerError, 50000, "暂时无法保存商户偏好")
		return
	}
	response.Success(c, gin.H{"remembered": req.Action == "remember"})
}
