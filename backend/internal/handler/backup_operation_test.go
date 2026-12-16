package handler

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/sky/personal-ledger/internal/database"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/repository"
	"github.com/sky/personal-ledger/internal/service"
)

func TestRestoreRetryMustNotReplaceLaterLedgerChanges(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db, err := database.Init(filepath.Join(t.TempDir(), "ledger.db"))
	if err != nil {
		t.Fatal(err)
	}
	r := repository.NewRepositories(db)
	u := &model.User{Username: "restore-test", PasswordHash: "synthetic"}
	if err := r.User.Create(u); err != nil {
		t.Fatal(err)
	}
	s := service.NewBackupService(db, r.Account, r.Category, r.Transaction, r.Budget, r.Reminder, r.Lending, r.Template, r.Notification, r.Tag, r.User, r.FamilyMember, r.AIReport, 4096)
	h := NewBackupHandler(s, nil)
	router := gin.New()
	router.POST("/restore", func(c *gin.Context) { c.Set("userID", u.ID); h.Restore(c) })
	accountID, requestID := uuid.NewString(), uuid.NewString()
	b := &service.FullBackupData{Version: "2.1", Accounts: []model.Account{{ID: accountID, UserID: u.ID, Name: "Synthetic cash", Type: "cash", CurrentBalance: 12}}}
	call := func() {
		req := newRestoreRequest(t, b)
		req.Header.Set("X-Restore-Operation-ID", requestID)
		res := httptest.NewRecorder()
		router.ServeHTTP(res, req)
		if res.Code != http.StatusOK {
			t.Fatalf("status=%d body=%s", res.Code, res.Body.String())
		}
	}
	call()
	if err := db.Model(&model.Account{}).Where("id = ?", accountID).Update("current_balance_cents", 4500).Error; err != nil {
		t.Fatal(err)
	}
	call() // Same submitted intention after a lost response must only return its result.
	var account model.Account
	if err := db.First(&account, "id = ?", accountID).Error; err != nil {
		t.Fatal(err)
	}
	if account.CurrentBalance.Float64() != 45 {
		t.Fatalf("retry replaced later ledger changes: balance=%v, want 45", account.CurrentBalance)
	}
	router.GET("/restore/:operationID", func(c *gin.Context) { c.Set("userID", u.ID); h.RestoreStatus(c) })
	router.POST("/restore/:operationID/cancel", func(c *gin.Context) { c.Set("userID", u.ID); h.CancelRestoreOperation(c) })
	cancel := func(id, want string) {
		t.Helper()
		res := httptest.NewRecorder()
		router.ServeHTTP(res, httptest.NewRequest("POST", "/restore/"+id+"/cancel", nil))
		var envelope struct {
			Data service.RestoreResult `json:"data"`
		}
		if json.Unmarshal(res.Body.Bytes(), &envelope) != nil || res.Code != 200 ||
			res.Header().Get("Cache-Control") != "private, no-store" ||
			envelope.Data.OperationID != id || envelope.Data.State != want {
			t.Fatalf("cancel %s: status %d, result %+v", id, res.Code, envelope.Data)
		}
	}
	cancel(requestID, "completed")
	sealed := uuid.NewString()
	cancel(sealed, "not_committed")
	cancel(sealed, "not_committed")
	late := newRestoreRequest(t, b)
	late.Header.Set("X-Restore-Operation-ID", sealed)
	lateResult := httptest.NewRecorder()
	router.ServeHTTP(lateResult, late)
	if lateResult.Code != http.StatusConflict {
		t.Fatalf("delayed upload after cancellation returned %d", lateResult.Code)
	}
	cancel(sealed, "not_committed")
	if err := db.First(&account, "id = ?", accountID).Error; err != nil || account.CurrentBalance.Float64() != 45 {
		t.Fatal("cancellation or delayed request replaced the ledger")
	}
	if other, err := s.RestoreStatus(u.ID+1, sealed); err != nil || other.State != "unknown" {
		t.Fatal("cancelled operation leaked between owners")
	}
	router.GET("/other/:operationID", func(c *gin.Context) { c.Set("userID", u.ID+1); h.RestoreStatus(c) })
	for path, want := range map[string]string{"/restore/": "completed", "/other/": "unknown"} {
		res := httptest.NewRecorder()
		router.ServeHTTP(res, httptest.NewRequest("GET", path+requestID, nil))
		var body struct {
			Data service.RestoreResult `json:"data"`
		}
		if err := json.Unmarshal(res.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		if res.Code != 200 || res.Header().Get("Cache-Control") != "private, no-store" || body.Data.State != want {
			t.Fatalf("scoped status: code=%d cache=%q state=%s", res.Code, res.Header().Get("Cache-Control"), body.Data.State)
		}
	}
	// A rejected replacement upload must not describe an earlier committed
	// operation as unfinished. Its result remains available without a replay.
	b.Accounts[0].Name = strings.Repeat("x", 8192)
	req := newRestoreRequest(t, b)
	req.Header.Set("X-Restore-Operation-ID", requestID)
	res := httptest.NewRecorder()
	router.ServeHTTP(res, req)
	if !strings.Contains(res.Body.String(), "此前已恢复完成") || strings.Contains(res.Body.String(), "恢复未完成") {
		t.Fatalf("misleading completed retry: status=%d body=%s", res.Code, res.Body.String())
	}
}
