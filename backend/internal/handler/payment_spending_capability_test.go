package handler

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestDebtCapabilitiesAdvertiseReminderSpendingPolicy(t *testing.T) {
	router := gin.New()
	NewDebtHandler(nil).RegisterRoutes(router.Group("/debt"))
	result := performCatalogRequest(router, http.MethodGet, "/debt/capabilities", "")
	assertHandlerStatus(t, result, http.StatusOK)
	var envelope struct {
		Data struct {
			Version int `json:"reminder_spending_policy_version"`
		} `json:"data"`
	}
	if err := json.Unmarshal(result.Body.Bytes(), &envelope); err != nil {
		t.Fatal(err)
	}
	if envelope.Data.Version != 1 {
		t.Fatal("clients cannot distinguish a backend that silently ignores the new payment policy")
	}
}
