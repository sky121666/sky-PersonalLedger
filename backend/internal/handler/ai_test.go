package handler

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/sky/personal-ledger/internal/database"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/repository"
	"github.com/sky/personal-ledger/internal/service"
)

func TestAIReportErrorsKeepPublicContractWithoutPersistenceDetails(t *testing.T) {
	gin.SetMode(gin.TestMode)
	for _, test := range []struct {
		name   string
		cause  error
		status int
		code   int
	}{
		{"limited", service.ErrAIReportGenerationLimited, http.StatusTooManyRequests, 42900},
		{"invalid-content", service.ErrAIReportContentInvalid, http.StatusBadGateway, 50200},
		{"running", service.ErrAIReportRunning, http.StatusConflict, 40900},
	} {
		for _, wrapped := range []bool{false, true} {
			t.Run(fmt.Sprintf("%s/wrapped=%t", test.name, wrapped), func(t *testing.T) {
				err := test.cause
				if wrapped {
					err = fmt.Errorf("%w; persist failed AI report state: internal-diagnostic-marker", err)
				}
				recorder := httptest.NewRecorder()
				context, _ := gin.CreateTestContext(recorder)
				writeAIReportError(context, err)
				if recorder.Code != test.status {
					t.Fatalf("status = %d, want %d", recorder.Code, test.status)
				}
				var body struct {
					Code    int    `json:"code"`
					Message string `json:"message"`
				}
				if err := json.Unmarshal(recorder.Body.Bytes(), &body); err != nil {
					t.Fatal(err)
				}
				if body.Code != test.code || body.Message != test.cause.Error() {
					t.Fatalf("response = %+v, want code %d and public sentinel message", body, test.code)
				}
				if strings.Contains(recorder.Body.String(), "internal-diagnostic-marker") {
					t.Fatal("response exposed persistence details")
				}
			})
		}
	}
}

func TestAIProviderHandlerDoesNotReturnRawAPIKey(t *testing.T) {
	handler, _, userID := newAIProviderTestHandler(t)

	response := performAIProviderRequest(handler, userID, http.MethodPost, "/ai/providers", map[string]any{
		"name":     "DeepSeek",
		"base_url": "https://api.deepseek.com",
		"api_key":  "sk-secret",
		"model":    "deepseek-chat",
		"enabled":  true,
	})
	if response.Code != http.StatusCreated {
		t.Fatalf("create status = %d, body = %s", response.Code, response.Body.String())
	}
	if strings.Contains(response.Body.String(), "sk-secret") {
		t.Fatalf("create response leaked api key: %s", response.Body.String())
	}

	listResponse := performAIProviderRequest(handler, userID, http.MethodGet, "/ai/providers", nil)
	if listResponse.Code != http.StatusOK {
		t.Fatalf("list status = %d, body = %s", listResponse.Code, listResponse.Body.String())
	}
	if strings.Contains(listResponse.Body.String(), "sk-secret") {
		t.Fatalf("list response leaked api key: %s", listResponse.Body.String())
	}
}

func TestAIProviderListDoesNotExposeDatabaseError(t *testing.T) {
	handler, repos, userID := newAIProviderTestHandler(t)
	sqlDB, err := repos.AIProvider.DB().DB()
	if err != nil {
		t.Fatalf("get sql db: %v", err)
	}
	if err := sqlDB.Close(); err != nil {
		t.Fatalf("close sql db: %v", err)
	}

	response := performAIProviderRequest(handler, userID, http.MethodGet, "/ai/providers", nil)

	if response.Code != http.StatusInternalServerError {
		t.Fatalf("list status = %d, want 500; body = %s", response.Code, response.Body.String())
	}
	if !strings.Contains(response.Body.String(), "failed to list AI providers") {
		t.Fatalf("body = %s, want generic AI provider list error", response.Body.String())
	}
	if strings.Contains(strings.ToLower(response.Body.String()), "database") ||
		strings.Contains(strings.ToLower(response.Body.String()), "sql") {
		t.Fatalf("response exposed database error: %s", response.Body.String())
	}
}

func newAIProviderTestHandler(t *testing.T) (*AIHandler, *repository.Repositories, uint) {
	t.Helper()
	gin.SetMode(gin.TestMode)

	db, err := database.Init(filepath.Join(t.TempDir(), "ledger.db"))
	if err != nil {
		t.Fatalf("init db: %v", err)
	}
	repos := repository.NewRepositories(db)
	user := &model.User{Username: "admin", PasswordHash: "hash"}
	if err := repos.User.Create(user); err != nil {
		t.Fatalf("create user: %v", err)
	}
	providerService := service.NewAIProviderService(repos.AIProvider, service.NewOpenAICompatibleClient(nil))
	return NewAIHandler(providerService, nil, nil), repos, user.ID
}

func performAIProviderRequest(handler *AIHandler, userID uint, method string, path string, payload any) *httptest.ResponseRecorder {
	router := gin.New()
	router.Use(func(c *gin.Context) {
		c.Set("userID", userID)
		c.Next()
	})
	router.GET("/ai/providers", handler.ListProviders)
	router.POST("/ai/providers", handler.CreateProvider)
	router.PUT("/ai/providers/:id", handler.UpdateProvider)
	router.DELETE("/ai/providers/:id", handler.DeleteProvider)
	router.POST("/ai/providers/:id/test", handler.TestProvider)

	var body *bytes.Reader
	if payload == nil {
		body = bytes.NewReader(nil)
	} else {
		data, _ := json.Marshal(payload)
		body = bytes.NewReader(data)
	}
	request := httptest.NewRequest(method, path, body)
	request.Header.Set("Content-Type", "application/json")
	response := httptest.NewRecorder()
	router.ServeHTTP(response, request)
	return response
}
