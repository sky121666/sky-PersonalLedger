package service

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/sky/personal-ledger/internal/database"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/repository"
)

func newAIProviderTestService(t *testing.T) (*AIProviderService, *repository.Repositories, uint) {
	t.Helper()
	db, err := database.Init(filepath.Join(t.TempDir(), "ledger.db"))
	if err != nil {
		t.Fatalf("init db: %v", err)
	}
	repos := repository.NewRepositories(db)
	user := &model.User{Username: "admin", PasswordHash: "hash"}
	if err := repos.User.Create(user); err != nil {
		t.Fatalf("create user: %v", err)
	}
	return NewAIProviderService(repos.AIProvider, NewOpenAICompatibleClient(nil)), repos, user.ID
}

func TestAIProviderCreateListUpdateDeleteDoesNotExposeAPIKey(t *testing.T) {
	svc, _, userID := newAIProviderTestService(t)

	provider, err := svc.Create(userID, SaveAIProviderRequest{
		Name:    "DeepSeek",
		BaseURL: "https://api.deepseek.com",
		APIKey:  "sk-secret",
		Model:   "deepseek-chat",
		Enabled: true,
	})
	if err != nil {
		t.Fatalf("create provider: %v", err)
	}
	if provider.ID == "" {
		t.Fatal("provider ID should be generated")
	}
	if provider.APIKey != "" {
		t.Fatalf("provider response api key = %q, want empty", provider.APIKey)
	}

	list, err := svc.List(userID)
	if err != nil {
		t.Fatalf("list providers: %v", err)
	}
	if len(list) != 1 {
		t.Fatalf("list len = %d, want 1", len(list))
	}
	if list[0].APIKey != "" {
		t.Fatalf("listed provider api key = %q, want empty", list[0].APIKey)
	}

	updated, err := svc.Update(provider.ID, userID, SaveAIProviderRequest{
		Name:    "DeepSeek Main",
		BaseURL: "https://api.deepseek.com/v1",
		APIKey:  "",
		Model:   "deepseek-reasoner",
		Enabled: false,
	})
	if err != nil {
		t.Fatalf("update provider: %v", err)
	}
	if updated.Name != "DeepSeek Main" || updated.Model != "deepseek-reasoner" || updated.Enabled {
		t.Fatalf("updated provider = %#v", updated)
	}

	if err := svc.Delete(provider.ID, userID); err != nil {
		t.Fatalf("delete provider: %v", err)
	}
	list, err = svc.List(userID)
	if err != nil {
		t.Fatalf("list after delete: %v", err)
	}
	if len(list) != 0 {
		t.Fatalf("list len after delete = %d, want 0", len(list))
	}
}

func TestAIProviderNewServiceRequiresNewKey(t *testing.T) {
	svc, _, uid := newAIProviderTestService(t)
	req := SaveAIProviderRequest{Name: "demo", BaseURL: "https://example.org", Model: "demo", APIKey: "synthetic-example"}
	p, err := svc.Create(uid, req)
	if err != nil {
		t.Fatal(err)
	}
	req.APIKey = ""
	req.BaseURL = "https://example.org:443/v1"
	if _, err := svc.Update(p.ID, uid, req); err != nil {
		t.Fatal(err)
	}
	if sameProviderOrigin("https://example.org", "http://example.org:443") {
		t.Fatal("origin includes the transport scheme")
	}
	for _, address := range []string{"https://example.org:9443", "https://example.net"} {
		req.BaseURL = address
		if _, err := svc.Update(p.ID, uid, req); err != ErrAIProviderKeyRequired {
			t.Fatalf("update without new credential: %v", err)
		}
	}
	list, err := svc.List(uid)
	if err != nil || len(list) != 1 || list[0].BaseURL != "https://example.org:443/v1" {
		t.Fatal("rejected update changed service")
	}
	req.BaseURL, req.APIKey = "https://example.net", "synthetic-replacement"
	if _, err := svc.Update(p.ID, uid, req); err != nil {
		t.Fatal(err)
	}
}

func TestAIProviderRejectsUnsupportedType(t *testing.T) {
	svc, _, userID := newAIProviderTestService(t)

	_, err := svc.Create(userID, SaveAIProviderRequest{
		Name:         "DeepSeek",
		ProviderType: "unsupported_provider",
		BaseURL:      "https://api.deepseek.com",
		APIKey:       "sk-secret",
		Model:        "deepseek-chat",
		Enabled:      true,
	})
	if !errors.Is(err, ErrAIProviderTypeUnsupported) {
		t.Fatalf("err = %v, want ErrAIProviderTypeUnsupported", err)
	}
}

func TestAIProviderRejectsInvalidBaseURL(t *testing.T) {
	svc, _, userID := newAIProviderTestService(t)

	_, err := svc.Create(userID, SaveAIProviderRequest{
		Name:    "DeepSeek",
		BaseURL: "ftp://api.deepseek.com",
		APIKey:  "sk-secret",
		Model:   "deepseek-chat",
		Enabled: true,
	})
	if !errors.Is(err, ErrAIProviderBaseURLInvalid) {
		t.Fatalf("err = %v, want ErrAIProviderBaseURLInvalid", err)
	}
}

func TestAIProviderAllowsOnlyHTTPSOrLoopbackHTTPBaseURL(t *testing.T) {
	svc, _, userID := newAIProviderTestService(t)

	for _, baseURL := range []string{
		"http://api.deepseek.com",
		"https://token@api.deepseek.com",
		"https://api.deepseek.com?api_key=sk-test",
		"https://api.deepseek.com#sk-test",
	} {
		_, err := svc.Create(userID, SaveAIProviderRequest{
			Name:    "Invalid",
			BaseURL: baseURL,
			APIKey:  "sk-test",
			Model:   "deepseek-v4-flash",
		})
		if !errors.Is(err, ErrAIProviderBaseURLInvalid) {
			t.Fatalf("base url %q err = %v, want ErrAIProviderBaseURLInvalid", baseURL, err)
		}
	}

	for _, baseURL := range []string{"https://api.deepseek.com", "http://localhost:11434", "http://127.0.0.1:8080", "http://[::1]:8080", "https://10.0.0.1"} {
		_, err := svc.Create(userID, SaveAIProviderRequest{
			Name:    "Secure default",
			BaseURL: baseURL,
			APIKey:  "sk-test",
			Model:   "deepseek-v4-flash",
		})
		if baseURL == "https://api.deepseek.com" {
			if err != nil {
				t.Fatalf("base url %q err = %v, want nil", baseURL, err)
			}
			continue
		}
		if !errors.Is(err, ErrAIProviderBaseURLInvalid) {
			t.Fatalf("base url %q err = %v, want ErrAIProviderBaseURLInvalid", baseURL, err)
		}
	}

	privateSvc := svc.WithPrivateOutboundNetworks(true)
	for _, baseURL := range []string{"http://localhost:11434", "http://127.0.0.1:8080", "http://[::1]:8080"} {
		if _, err := privateSvc.Create(userID, SaveAIProviderRequest{
			Name:    "Allowed",
			BaseURL: baseURL,
			APIKey:  "sk-test",
			Model:   "deepseek-v4-flash",
		}); err != nil {
			t.Fatalf("base url %q err = %v, want nil", baseURL, err)
		}
	}
}

func TestAIProviderPresetsIncludeDeepSeekDefaults(t *testing.T) {
	svc, _, _ := newAIProviderTestService(t)

	presets := svc.ListPresets()
	if len(presets) == 0 {
		t.Fatal("presets should not be empty")
	}
	var deepSeek *AIProviderPresetResponse
	for i := range presets {
		if presets[i].ID == "deepseek" {
			deepSeek = &presets[i]
			break
		}
	}
	if deepSeek == nil {
		t.Fatal("deepseek preset missing")
	}
	if deepSeek.ProviderType != aiProviderTypeOpenAICompatible ||
		deepSeek.BaseURL != "https://api.deepseek.com" ||
		deepSeek.Model != "deepseek-flash" || !containsString(deepSeek.Models, "deepseek-flash") {
		t.Fatalf("deepseek preset = %#v", deepSeek)
	}
	if !containsString(deepSeek.Models, "deepseek-v4-flash") ||
		!containsString(deepSeek.Models, "deepseek-v4-pro") ||
		!containsString(deepSeek.Models, "deepseek-chat") ||
		!containsString(deepSeek.Models, "deepseek-reasoner") {
		t.Fatalf("deepseek models = %#v, want current v4 models and legacy compatibility options", deepSeek.Models)
	}
}

func containsString(values []string, want string) bool {
	for _, value := range values {
		if value == want {
			return true
		}
	}
	return false
}

func TestAIProviderProtectsStoredAPIKeyWhenEncryptionSecretConfigured(t *testing.T) {
	_, repos, userID := newAIProviderTestService(t)
	svc := NewAIProviderService(
		repos.AIProvider,
		NewOpenAICompatibleClient(nil),
		"test-secret-with-at-least-32-characters",
	)

	provider, err := svc.Create(userID, SaveAIProviderRequest{
		Name:    "DeepSeek",
		BaseURL: "https://api.deepseek.com",
		APIKey:  "sk-secret",
		Model:   "deepseek-chat",
		Enabled: true,
	})
	if err != nil {
		t.Fatalf("create provider: %v", err)
	}

	stored, err := repos.AIProvider.GetByID(provider.ID)
	if err != nil {
		t.Fatalf("get stored provider: %v", err)
	}
	if stored.APIKeyCiphertext == "sk-secret" {
		t.Fatal("stored api key was not encrypted")
	}
	if !strings.HasPrefix(stored.APIKeyCiphertext, aiSecretPrefix) {
		t.Fatalf("stored api key prefix = %q, want encrypted prefix", stored.APIKeyCiphertext)
	}
	revealed, err := revealAISecret(stored.APIKeyCiphertext, "test-secret-with-at-least-32-characters")
	if err != nil {
		t.Fatalf("reveal stored api key: %v", err)
	}
	if revealed != "sk-secret" {
		t.Fatalf("revealed api key = %q, want original key", revealed)
	}
}

func TestAIProviderStartupMigrationReencryptsFallbackKey(t *testing.T) {
	_, repos, userID := newAIProviderTestService(t)
	oldKey := "old-ai-credential-key-with-at-least-32-characters"
	newKey := "new-ai-credential-key-with-at-least-32-characters"
	oldCiphertext, err := protectAISecret("sk-rotated", oldKey)
	if err != nil {
		t.Fatalf("protect old AI credential: %v", err)
	}
	provider := &model.AIProvider{
		UserID:           userID,
		Name:             "Migrating provider",
		ProviderType:     aiProviderTypeOpenAICompatible,
		BaseURL:          "https://api.example.com",
		APIKeyCiphertext: oldCiphertext,
		Model:            "example-model",
	}
	if err := repos.AIProvider.Create(provider); err != nil {
		t.Fatalf("seed old AI credential: %v", err)
	}

	svc := NewAIProviderService(repos.AIProvider, NewOpenAICompatibleClient(nil), newKey, oldKey)
	if err := svc.MigrateStoredSecrets(); err != nil {
		t.Fatalf("migrate fallback-key AI credential: %v", err)
	}
	first, err := repos.AIProvider.GetByID(provider.ID)
	if err != nil {
		t.Fatalf("load migrated AI credential: %v", err)
	}
	if first.APIKeyCiphertext == oldCiphertext {
		t.Fatal("fallback-key AI ciphertext was not rotated")
	}
	plainText, err := revealAISecret(first.APIKeyCiphertext, newKey)
	if err != nil || plainText != "sk-rotated" {
		t.Fatalf("reveal migrated AI credential: plaintext=%q err=%v", plainText, err)
	}
	if _, err := revealAISecret(first.APIKeyCiphertext, oldKey); err == nil {
		t.Fatal("migrated AI credential still decrypts with fallback key")
	}

	if err := svc.MigrateStoredSecrets(); err != nil {
		t.Fatalf("repeat AI credential migration: %v", err)
	}
	second, err := repos.AIProvider.GetByID(provider.ID)
	if err != nil {
		t.Fatalf("reload AI credential: %v", err)
	}
	if second.APIKeyCiphertext != first.APIKeyCiphertext {
		t.Fatal("idempotent AI migration rewrote active-key ciphertext")
	}
}

func TestAIProviderStartupMigrationDoesNotPartiallyWriteOnKeyMismatch(t *testing.T) {
	_, repos, userID := newAIProviderTestService(t)
	activeKey := "active-ai-credential-key-with-at-least-32-characters"
	unknownKey := "unknown-ai-credential-key-with-at-least-32-characters"
	unknownCiphertext, err := protectAISecret("sk-unknown", unknownKey)
	if err != nil {
		t.Fatalf("protect incompatible AI credential: %v", err)
	}
	providers := []*model.AIProvider{
		{UserID: userID, Name: "Plaintext", ProviderType: aiProviderTypeOpenAICompatible, BaseURL: "https://one.example.com", APIKeyCiphertext: "sk-plaintext", Model: "one"},
		{UserID: userID, Name: "Unknown", ProviderType: aiProviderTypeOpenAICompatible, BaseURL: "https://two.example.com", APIKeyCiphertext: unknownCiphertext, Model: "two"},
	}
	for _, provider := range providers {
		if err := repos.AIProvider.Create(provider); err != nil {
			t.Fatalf("seed AI provider: %v", err)
		}
	}

	svc := NewAIProviderService(repos.AIProvider, NewOpenAICompatibleClient(nil), activeKey)
	if err := svc.MigrateStoredSecrets(); err == nil {
		t.Fatal("migration with an incompatible AI credential unexpectedly succeeded")
	}
	first, err := repos.AIProvider.GetByID(providers[0].ID)
	if err != nil {
		t.Fatalf("reload plaintext AI credential: %v", err)
	}
	if first.APIKeyCiphertext != "sk-plaintext" {
		t.Fatalf("failed AI migration partially rewrote earlier credential: %q", first.APIKeyCiphertext)
	}
}

func TestOpenAICompatibleChatCompletionsURL(t *testing.T) {
	cases := map[string]string{
		"https://api.deepseek.com":     "https://api.deepseek.com/chat/completions",
		"https://api.deepseek.com/":    "https://api.deepseek.com/chat/completions",
		"https://api.example.com":      "https://api.example.com/v1/chat/completions",
		"https://api.example.com/":     "https://api.example.com/v1/chat/completions",
		"https://api.example.com/v1":   "https://api.example.com/v1/chat/completions",
		"https://api.example.com/v1/":  "https://api.example.com/v1/chat/completions",
		"https://gateway.local/custom": "https://gateway.local/custom/v1/chat/completions",
	}
	for input, want := range cases {
		got := NormalizeOpenAIChatCompletionsURL(input)
		if got != want {
			t.Fatalf("NormalizeOpenAIChatCompletionsURL(%q) = %q, want %q", input, got, want)
		}
	}
}

func TestAIProviderTestConnectionUsesOpenAICompatibleRequest(t *testing.T) {
	var gotAuth string
	var gotPath string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth = r.Header.Get("Authorization")
		gotPath = r.URL.Path
		var payload map[string]any
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
			t.Fatalf("decode request: %v", err)
		}
		if payload["model"] != "deepseek-chat" {
			t.Fatalf("model = %v, want deepseek-chat", payload["model"])
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"ok"}}]}`))
	}))
	defer server.Close()

	svc, repos, userID := newAIProviderTestService(t)
	svc = NewAIProviderService(repos.AIProvider, NewOpenAICompatibleClient(server.Client(), true)).WithPrivateOutboundNetworks(true)
	provider, err := svc.Create(userID, SaveAIProviderRequest{
		Name:    "Fake",
		BaseURL: server.URL,
		APIKey:  "sk-test",
		Model:   "deepseek-chat",
		Enabled: true,
	})
	if err != nil {
		t.Fatalf("create provider: %v", err)
	}

	if err := svc.TestConnection(provider.ID, userID); err != nil {
		t.Fatalf("test connection: %v", err)
	}
	if gotPath != "/v1/chat/completions" {
		t.Fatalf("request path = %q, want /v1/chat/completions", gotPath)
	}
	if gotAuth != "Bearer sk-test" {
		t.Fatalf("authorization = %q, want bearer key", gotAuth)
	}
}
