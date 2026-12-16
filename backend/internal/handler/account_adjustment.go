package handler

import (
	"encoding/json"
	"errors"
	"regexp"

	"github.com/gin-gonic/gin"
	"github.com/sky/personal-ledger/internal/middleware"
	"github.com/sky/personal-ledger/internal/money"
	"github.com/sky/personal-ledger/internal/service"
	"github.com/sky/personal-ledger/pkg/response"
)

var adjustmentDecimal = regexp.MustCompile(`^-?[0-9]+(\.[0-9]{1,2})?$`)

func (h *AccountHandler) AdjustBalance(c *gin.Context) {
	var body struct {
		Expected  json.RawMessage `json:"expected_balance"`
		Actual    json.RawMessage `json:"actual_balance"`
		Reason    string          `json:"reason"`
		RequestID string          `json:"request_id"`
	}
	var expected, actual money.Amount
	// money.Amount normally rounds sub-cent input. Reconciliation requires exact cents.
	if c.ShouldBindJSON(&body) != nil || !adjustmentDecimal.Match(body.Expected) || !adjustmentDecimal.Match(body.Actual) ||
		expected.UnmarshalJSON(body.Expected) != nil || actual.UnmarshalJSON(body.Actual) != nil {
		response.BadRequest(c, "请填写有效的账面余额和实际余额，最多两位小数")
		return
	}
	result, err := h.service.AdjustBalance(c.Param("id"), middleware.GetUserID(c), service.AccountAdjustmentRequest{
		ExpectedBalance: expected, ActualBalance: actual, Reason: body.Reason, RequestID: body.RequestID,
	})
	switch {
	case err == nil:
		response.Success(c, result)
	case errors.Is(err, service.ErrAccountNotFound):
		response.NotFound(c, "账户不存在")
	case errors.Is(err, service.ErrInvalidAdjustment), errors.Is(err, service.ErrAdjustmentUnavailable):
		response.Error(c, 422, 42200, err.Error())
	case errors.Is(err, service.ErrAdjustmentStale):
		response.Error(c, 409, 40900, err.Error())
	case errors.Is(err, service.ErrTransactionIdempotencyConflict):
		response.Error(c, 409, 40903, err.Error())
	default:
		internalServerError(c, err, "failed to adjust account balance")
	}
}
