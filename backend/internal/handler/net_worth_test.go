package handler

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/service"
)

func TestNetWorthHandlerCurrentUnknownAndDecisionConflict(t *testing.T) {
	_, repos, owner := newLendingHandlerForTest(t)
	db := repos.Transaction.DB()
	if err := db.AutoMigrate(&model.NetWorthDecision{}); err != nil {
		t.Fatal(err)
	}
	loan := model.Lending{ID: uuid.NewString(), UserID: owner, Type: "lend_out",
		ContactName: "Fixture", Principal: 300, CurrentBalance: 300, LendDate: time.Now()}
	if err := db.Create(&loan).Error; err != nil {
		t.Fatal(err)
	}
	handler := NewNetWorthHandler(service.NewNetWorthService(db))
	router := gin.New()
	router.Use(func(c *gin.Context) { c.Set("userID", owner) })
	router.GET("/net-worth", handler.Current)
	router.POST("/net-worth/decisions", handler.Decide)
	get := httptest.NewRecorder()
	router.ServeHTTP(get, httptest.NewRequest(http.MethodGet, "/net-worth", nil))
	if get.Code != http.StatusOK || !strings.Contains(get.Body.String(), `"extended_net_worth":null`) {
		t.Fatalf("current net worth = %d %s", get.Code, get.Body.String())
	}
	var body struct{ Data service.NetWorthResponse }
	if err := json.Unmarshal(get.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if len(body.Data.Candidates) != 1 {
		t.Fatalf("candidates = %+v", body.Data)
	}
	item := body.Data.Candidates[0]
	requestBody, err := json.Marshal(service.NetWorthDecisionRequest{
		SourceType: item.SourceType, SourceID: item.SourceID, SourceRevision: item.SourceRevision,
		Decision: model.NetWorthInclude,
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.Model(&loan).Update("current_balance_cents", 20000).Error; err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest(http.MethodPost, "/net-worth/decisions", bytes.NewReader(requestBody))
	request.Header.Set("Content-Type", "application/json")
	post := httptest.NewRecorder()
	router.ServeHTTP(post, request)
	if post.Code != http.StatusConflict || !strings.Contains(post.Body.String(), "刷新") {
		t.Fatalf("stale decision = %d %s", post.Code, post.Body.String())
	}
}

func TestNetWorthHandlerDeleteNonzeroLendingReturnsFriendlyConflict(t *testing.T) {
	handler, repos, owner := newLendingHandlerForTest(t)
	row := model.Lending{ID: uuid.NewString(), UserID: owner, Type: "borrow_in", ContactName: "Fixture",
		Principal: 300, CurrentBalance: 300, LendDate: time.Now()}
	if err := repos.Transaction.DB().Create(&row).Error; err != nil {
		t.Fatal(err)
	}
	router := gin.New()
	router.DELETE("/lendings/:id", func(c *gin.Context) {
		c.Set("userID", owner)
		handler.Delete(c)
	})
	result := httptest.NewRecorder()
	router.ServeHTTP(result, httptest.NewRequest(http.MethodDelete, "/lendings/"+row.ID, nil))
	if result.Code != http.StatusConflict || !strings.Contains(result.Body.String(), "未结清") {
		t.Fatalf("delete conflict = %d %s", result.Code, result.Body.String())
	}
}

func TestNetWorthHandlerDoesNotLeakDatabaseErrors(t *testing.T) {
	_, repos, owner := newLendingHandlerForTest(t)
	db := repos.Transaction.DB()
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	if err := sqlDB.Close(); err != nil {
		t.Fatal(err)
	}
	router := gin.New()
	handler := NewNetWorthHandler(service.NewNetWorthService(db))
	router.GET("/net-worth", func(c *gin.Context) {
		c.Set("userID", owner)
		handler.Current(c)
	})
	result := httptest.NewRecorder()
	router.ServeHTTP(result, httptest.NewRequest(http.MethodGet, "/net-worth", nil))
	if result.Code != http.StatusInternalServerError || strings.Contains(result.Body.String(), "database") ||
		strings.Contains(strings.ToLower(result.Body.String()), "sql") {
		t.Fatalf("unsafe database error = %d %s", result.Code, result.Body.String())
	}
}
