package handler

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/sky/personal-ledger/internal/database"
	"github.com/sky/personal-ledger/internal/middleware"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/repository"
	"github.com/sky/personal-ledger/internal/service"
	"github.com/sky/personal-ledger/pkg/jwt"
)

type homePresetProfile struct {
	ID         uint   `json:"id"`
	Username   string `json:"username"`
	Nickname   string `json:"nickname"`
	Email      string `json:"email"`
	Avatar     string `json:"avatar"`
	Bio        string `json:"bio"`
	HomePreset string `json:"home_preset"`
}

type homePresetEnvelope struct {
	Code    int               `json:"code"`
	Message string            `json:"message"`
	Data    homePresetProfile `json:"data"`
}

func newHomePresetTestFixture(t *testing.T) (*AuthHandler, *repository.Repositories) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	db, err := database.Init(filepath.Join(t.TempDir(), "home-preset.db"))
	if err != nil {
		t.Fatalf("init db: %v", err)
	}
	repos := repository.NewRepositories(db)
	authService := service.NewAuthService(
		repos.User,
		repos.RefreshToken,
		repos.Category,
		repos.Account,
		jwt.NewManager("home-preset-test-secret-with-32-chars", 15, 60),
	)
	handler := NewAuthHandler(
		authService,
		service.NewAPITokenService(repos.APIToken),
		nil,
		middleware.NewRateLimiter(),
	)
	return handler, repos
}

func createHomePresetUser(t *testing.T, repos *repository.Repositories, username string) *model.User {
	t.Helper()
	user := &model.User{
		Username:     username,
		PasswordHash: "hash-" + username,
		Nickname:     "nick-" + username,
		Email:        username + "@example.test",
		Bio:          "bio-" + username,
	}
	if err := repos.User.Create(user); err != nil {
		t.Fatalf("create user %s: %v", username, err)
	}
	return user
}

func performHomePresetRequest(t *testing.T, handler *AuthHandler, userID *uint, method, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	router := gin.New()
	router.Use(func(c *gin.Context) {
		if userID != nil {
			c.Set("userID", *userID)
		}
		c.Next()
	})
	router.GET("/api/v1/auth/profile", handler.GetProfile)
	router.PUT("/api/v1/auth/profile", handler.UpdateProfile)
	router.PUT("/api/v1/auth/home-preset", handler.UpdateHomePreset)

	request := httptest.NewRequest(method, path, strings.NewReader(body))
	request.Header.Set("Content-Type", "application/json")
	recorder := httptest.NewRecorder()
	router.ServeHTTP(recorder, request)
	return recorder
}

func decodeHomePresetEnvelope(t *testing.T, recorder *httptest.ResponseRecorder) homePresetEnvelope {
	t.Helper()
	var got homePresetEnvelope
	if err := json.Unmarshal(recorder.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode response %q: %v", recorder.Body.String(), err)
	}
	return got
}

func TestGetProfileIncludesHomePresetDefault(t *testing.T) {
	handler, repos := newHomePresetTestFixture(t)
	user := createHomePresetUser(t, repos, "alice")
	userID := user.ID

	recorder := performHomePresetRequest(t, handler, &userID, http.MethodGet, "/api/v1/auth/profile", "")

	if recorder.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200; body=%s", recorder.Code, recorder.Body.String())
	}
	got := decodeHomePresetEnvelope(t, recorder)
	if got.Code != 0 {
		t.Fatalf("envelope code = %d, want 0; body=%s", got.Code, recorder.Body.String())
	}
	if got.Data.HomePreset != model.HomePresetOverview {
		t.Fatalf("home_preset = %q, want %q", got.Data.HomePreset, model.HomePresetOverview)
	}
}

func TestUpdateHomePresetReturnsFullProfile(t *testing.T) {
	handler, repos := newHomePresetTestFixture(t)
	user := createHomePresetUser(t, repos, "alice")
	userID := user.ID

	for _, preset := range []string{model.HomePresetBudget, model.HomePresetTransactions, model.HomePresetOverview} {
		t.Run(preset, func(t *testing.T) {
			body := `{"home_preset":"` + preset + `"}`
			recorder := performHomePresetRequest(t, handler, &userID, http.MethodPut, "/api/v1/auth/home-preset", body)
			if recorder.Code != http.StatusOK {
				t.Fatalf("status = %d, want 200; body=%s", recorder.Code, recorder.Body.String())
			}
			got := decodeHomePresetEnvelope(t, recorder)
			if got.Code != 0 || got.Message != "ok" {
				t.Fatalf("envelope = %#v, want success envelope; body=%s", got, recorder.Body.String())
			}
			if got.Data.HomePreset != preset {
				t.Fatalf("home_preset = %q, want %q", got.Data.HomePreset, preset)
			}
			if got.Data.ID != user.ID || got.Data.Username != user.Username || got.Data.Nickname != user.Nickname ||
				got.Data.Email != user.Email || got.Data.Bio != user.Bio {
				t.Fatalf("response is not the full profile: %#v", got.Data)
			}
		})
	}
}

func TestUpdateHomePresetRejectsInvalidValues(t *testing.T) {
	handler, repos := newHomePresetTestFixture(t)
	user := createHomePresetUser(t, repos, "alice")
	userID := user.ID

	cases := []struct {
		name string
		body string
	}{
		{"missing field", `{}`},
		{"foreign field", `{"home_preset":"budget","user_id":32}`},
		{"trailing data", `{"home_preset":"budget"} {}`},
		{"empty", `{"home_preset":""}`},
		{"unknown", `{"home_preset":"summary"}`},
		{"wrong case", `{"home_preset":"Overview"}`},
		{"padded", `{"home_preset":" budget"}`},
		{"wrong type", `{"home_preset":123}`},
		{"null", `{"home_preset":null}`},
		{"malformed", `{"home_preset":`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			recorder := performHomePresetRequest(t, handler, &userID, http.MethodPut, "/api/v1/auth/home-preset", tc.body)
			if recorder.Code != http.StatusBadRequest {
				t.Fatalf("status = %d, want 400; body=%s", recorder.Code, recorder.Body.String())
			}
			got := decodeHomePresetEnvelope(t, recorder)
			if got.Code != 40000 {
				t.Fatalf("envelope code = %d, want 40000; body=%s", got.Code, recorder.Body.String())
			}
		})
	}

	// A rejected request must never mutate the stored value.
	recorder := performHomePresetRequest(t, handler, &userID, http.MethodGet, "/api/v1/auth/profile", "")
	if got := decodeHomePresetEnvelope(t, recorder); got.Data.HomePreset != model.HomePresetOverview {
		t.Fatalf("home_preset after invalid requests = %q, want %q", got.Data.HomePreset, model.HomePresetOverview)
	}
}

func TestUpdateHomePresetIsUserScoped(t *testing.T) {
	handler, repos := newHomePresetTestFixture(t)
	alice := createHomePresetUser(t, repos, "alice")
	bob := createHomePresetUser(t, repos, "bob")
	aliceID, bobID := alice.ID, bob.ID

	recorder := performHomePresetRequest(t, handler, &aliceID, http.MethodPut, "/api/v1/auth/home-preset", `{"home_preset":"transactions"}`)
	if recorder.Code != http.StatusOK || decodeHomePresetEnvelope(t, recorder).Data.HomePreset != model.HomePresetTransactions {
		t.Fatalf("alice update = %d %s", recorder.Code, recorder.Body.String())
	}

	bobProfile := performHomePresetRequest(t, handler, &bobID, http.MethodGet, "/api/v1/auth/profile", "")
	if got := decodeHomePresetEnvelope(t, bobProfile); got.Data.HomePreset != model.HomePresetOverview {
		t.Fatalf("bob home_preset changed by alice = %q", got.Data.HomePreset)
	}

	recorder = performHomePresetRequest(t, handler, &bobID, http.MethodPut, "/api/v1/auth/home-preset", `{"home_preset":"budget"}`)
	if recorder.Code != http.StatusOK || decodeHomePresetEnvelope(t, recorder).Data.HomePreset != model.HomePresetBudget {
		t.Fatalf("bob update = %d %s", recorder.Code, recorder.Body.String())
	}

	aliceProfile := performHomePresetRequest(t, handler, &aliceID, http.MethodGet, "/api/v1/auth/profile", "")
	if got := decodeHomePresetEnvelope(t, aliceProfile); got.Data.HomePreset != model.HomePresetTransactions {
		t.Fatalf("alice home_preset changed by bob = %q", got.Data.HomePreset)
	}
}

func TestUpdateHomePresetIsIdempotentAndPreservesOtherFields(t *testing.T) {
	handler, repos := newHomePresetTestFixture(t)
	user := createHomePresetUser(t, repos, "alice")
	userID := user.ID

	for i := 0; i < 2; i++ {
		recorder := performHomePresetRequest(t, handler, &userID, http.MethodPut, "/api/v1/auth/home-preset", `{"home_preset":"budget"}`)
		if recorder.Code != http.StatusOK {
			t.Fatalf("save %d status = %d, want 200; body=%s", i, recorder.Code, recorder.Body.String())
		}
		got := decodeHomePresetEnvelope(t, recorder)
		if got.Data.HomePreset != model.HomePresetBudget {
			t.Fatalf("save %d home_preset = %q", i, got.Data.HomePreset)
		}
		if got.Data.Nickname != user.Nickname || got.Data.Email != user.Email || got.Data.Bio != user.Bio {
			t.Fatalf("save %d changed unrelated profile fields: %#v", i, got.Data)
		}
	}
}

func TestUpdateProfileDoesNotResetHomePreset(t *testing.T) {
	handler, repos := newHomePresetTestFixture(t)
	user := createHomePresetUser(t, repos, "alice")
	userID := user.ID

	// A dedicated preset save is followed by a legacy profile update that does
	// not know about the new field (old client / normal update path).
	set := performHomePresetRequest(t, handler, &userID, http.MethodPut, "/api/v1/auth/home-preset", `{"home_preset":"transactions"}`)
	if set.Code != http.StatusOK {
		t.Fatalf("set preset status = %d; body=%s", set.Code, set.Body.String())
	}

	legacy := performHomePresetRequest(t, handler, &userID, http.MethodPut, "/api/v1/auth/profile",
		`{"nickname":"Renamed","email":"renamed@example.test","avatar":"","bio":"new bio"}`)
	if legacy.Code != http.StatusOK {
		t.Fatalf("legacy profile update status = %d; body=%s", legacy.Code, legacy.Body.String())
	}

	got := decodeHomePresetEnvelope(t, legacy)
	if got.Data.HomePreset != model.HomePresetTransactions {
		t.Fatalf("legacy update reset home_preset to %q", got.Data.HomePreset)
	}
	if got.Data.Nickname != "Renamed" || got.Data.Bio != "new bio" {
		t.Fatalf("legacy profile update did not apply display fields: %#v", got.Data)
	}
}

func TestUpdateHomePresetRouteRequiresAuthentication(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	authService := service.NewAuthService(
		nil, nil, nil, nil,
		jwt.NewManager("route-contract-secret-with-32-characters", 15, 60),
	)
	SetupRoutesWithGroup(
		router.Group("/api/v1"),
		emptyRouteContractHandlers(),
		authService,
		service.NewAPITokenService(nil),
	)

	request := httptest.NewRequest(http.MethodPut, "/api/v1/auth/home-preset", strings.NewReader(`{"home_preset":"budget"}`))
	request.Header.Set("Content-Type", "application/json")
	recorder := httptest.NewRecorder()
	router.ServeHTTP(recorder, request)

	if recorder.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated status = %d, want 401; body=%s", recorder.Code, recorder.Body.String())
	}
}
