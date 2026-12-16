package handler

import (
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/sky/personal-ledger/internal/middleware"
	"github.com/sky/personal-ledger/internal/service"
	"github.com/sky/personal-ledger/pkg/response"
)

func recurringError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, service.ErrRecurringInvalid):
		response.BadRequest(c, err.Error())
	case errors.Is(err, service.ErrRecurringMissing):
		response.NotFound(c, err.Error())
	case errors.Is(err, service.ErrRecurringConflict):
		response.Error(c, http.StatusConflict, 40922, err.Error())
	default:
		if !handleTransactionRequestError(c, err) {
			internalServerError(c, err, "failed to process recurring rule")
		}
	}
}

func (h *TransactionHandler) ListRecurring(c *gin.Context) {
	data, err := h.service.ListRecurring(middleware.GetUserID(c))
	if err != nil {
		recurringError(c, err)
		return
	}
	response.Success(c, data)
}

func (h *TransactionHandler) CreateRecurring(c *gin.Context) {
	var req service.CreateRecurringRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "invalid request")
		return
	}
	data, err := h.service.CreateRecurring(middleware.GetUserID(c), req)
	if err != nil {
		recurringError(c, err)
		return
	}
	response.Created(c, data)
}

func (h *TransactionHandler) ActRecurring(c *gin.Context) {
	var req service.ActRecurringRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "invalid request")
		return
	}
	data, err := h.service.ActRecurring(middleware.GetUserID(c), c.Param("id"), req)
	if err != nil {
		recurringError(c, err)
		return
	}
	response.Success(c, data)
}
