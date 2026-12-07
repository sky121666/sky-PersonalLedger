package handler

import (
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/sky/personal-ledger/internal/middleware"
	"github.com/sky/personal-ledger/internal/service"
	"github.com/sky/personal-ledger/pkg/response"
)

type NetWorthHandler struct{ service *service.NetWorthService }

func NewNetWorthHandler(s *service.NetWorthService) *NetWorthHandler {
	return &NetWorthHandler{service: s}
}

func (h *NetWorthHandler) Current(c *gin.Context) {
	value, err := h.service.GetCurrent(middleware.GetUserID(c))
	if err != nil {
		internalServerError(c, err, "当前扩展金融净值加载失败，请稍后重试。")
		return
	}
	response.Success(c, value)
}

func (h *NetWorthHandler) Decide(c *gin.Context) {
	var req service.NetWorthDecisionRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "净值确认内容无效，请重新核对。")
		return
	}
	value, err := h.service.AppendDecision(middleware.GetUserID(c), req)
	if err != nil {
		switch {
		case errors.Is(err, service.ErrNetWorthConflict):
			response.Error(c, http.StatusConflict, 40900, "来源余额或确认关系已变化，请刷新后重新核对。")
		case errors.Is(err, service.ErrNetWorthInvalid):
			response.BadRequest(c, "无法确认：余额须明确，重复关系须指向同一方向的账户或已确认纳入项。")
		case errors.Is(err, service.ErrNetWorthMissing):
			response.NotFound(c, "净值来源已不存在，请刷新后核对。")
		default:
			internalServerError(c, err, "净值确认未能完成，请刷新查看结果后重试。")
		}
		return
	}
	response.Success(c, value)
}
