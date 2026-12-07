package handler

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/sky/personal-ledger/internal/authz"
	"github.com/sky/personal-ledger/internal/config"
	"github.com/sky/personal-ledger/internal/middleware"
	"github.com/sky/personal-ledger/internal/service"
)

func TestInventoryHTTPFactsOwnershipAndConflicts(t *testing.T) {
	_, _, repos, owner, other := newCatalogHandlerFixture(t)
	cfg := &config.Config{Storage: config.StorageConfig{UploadPath: t.TempDir(), BackupPath: t.TempDir()}}
	cfg.JWT.Secret = "inventory-test-secret-at-least-32-bytes"
	cfg.JWT.AccessExpire = 60
	services := service.NewServices(repos, cfg)
	r := gin.New()
	SetupRoutes(r, NewHandlers(services, nil, nil, cfg), services.Auth, services.APIToken)
	call := func(user uint, method, path, body string, status int) map[string]any {
		t.Helper()
		token, err := services.Auth.GetJWTManager().GenerateAccessToken(user)
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest(method, "/api/v1"+path, strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		if w.Code != status {
			t.Fatalf("%s %s status=%d want=%d body=%s", method, path, w.Code, status, w.Body)
		}
		var result struct {
			Data map[string]any `json:"data"`
		}
		_ = json.Unmarshal(w.Body.Bytes(), &result)
		return result.Data
	}
	empty := call(owner.ID, "GET", "/inventory", "", 200)
	if empty["categories"] == nil || len(empty["categories"].([]any)) != 0 || empty["items"] == nil {
		t.Fatalf("GET must be empty, nonnull and not seed: %#v", empty)
	}
	seed := call(owner.ID, "POST", "/inventory/initialize", "{}", 200)
	if len(seed["categories"].([]any)) != 39 {
		t.Fatalf("default categories = %d", len(seed["categories"].([]any)))
	}
	again := call(owner.ID, "POST", "/inventory/initialize", "{}", 200)
	if len(again["categories"].([]any)) != 39 {
		t.Fatal("initialize duplicated")
	}
	cat := call(owner.ID, "POST", "/inventory/categories", `{"name":"冷藏食品","parent_id":null,"kind":"food","appearance":null,"sort_order":1,"request_id":"cold-category"}`, 201)
	catID := cat["id"].(string)
	body := fmt.Sprintf(`{"name":"牛奶","spec":"250ml","category_id":%q,"appearance":{"kind":"emoji","value":"🥛","color":"#2563eb"},"batch":{"location":"冰箱","status":"have","expires_on":"2020-01-01"},"request_id":"milk-1"}`, catID)
	item := call(owner.ID, "POST", "/inventory/items", body, 201)
	id := item["id"].(string)
	if item["batches"].([]any)[0].(map[string]any)["status"] != "have" {
		t.Fatal("expiry changed stock")
	}
	retried := call(owner.ID, "POST", "/inventory/items", body, 201)
	if retried["id"] != id {
		t.Fatal("retry duplicated item")
	}
	call(owner.ID, "POST", "/inventory/items", strings.Replace(body, "250ml", "500ml", 1), 409)
	call(other.ID, "POST", "/inventory/items", body, 400)
	add := `{"location":"储藏室","status":"unknown","expires_on":"","request_id":"batch-1"}`
	item = call(owner.ID, "POST", "/inventory/items/"+id+"/batches", add, 201)
	item = call(owner.ID, "POST", "/inventory/items/"+id+"/batches", add, 201)
	if len(item["batches"].([]any)) != 2 {
		t.Fatal("batch retry duplicated")
	}
	call(owner.ID, "POST", "/inventory/items/"+id+"/batches", strings.Replace(add, "unknown", "low", 1), 409)
	batch := item["batches"].([]any)[0].(map[string]any)
	updateBatch := fmt.Sprintf(`{"location":"厨房","status":"none","expires_on":"2030-02-28","version":%v}`, batch["version"])
	call(owner.ID, "PUT", "/inventory/items/"+id+"/batches/"+batch["id"].(string), updateBatch, 200)
	call(owner.ID, "PUT", "/inventory/items/"+id+"/batches/"+batch["id"].(string), updateBatch, 409)
	update := fmt.Sprintf(`{"name":"鲜牛奶","spec":"250ml","category_id":%q,"appearance":null,"archived":true,"version":%v}`, catID, item["version"])
	call(owner.ID, "PUT", "/inventory/items/"+id, update, 200)
	call(owner.ID, "PUT", "/inventory/items/"+id, update, 409)
	call(other.ID, "PUT", "/inventory/items/"+id, update, 404)
	call(other.ID, "POST", "/inventory/items/"+id+"/batches", add, 404)
	for _, invalid := range []string{
		strings.Replace(body, "2020-01-01", "2025-02-29", 1), strings.Replace(body, "have", "plenty", 1),
		strings.Replace(body, "🥛", "hello", 1), strings.Replace(body, "#2563eb", "red", 1),
		strings.Replace(body, `"emoji","value":"🥛"`, `"photo","value":"https://example.com/a.png"`, 1),
		strings.Replace(body, `"emoji","value":"🥛"`, `"icon","value":"mdi:../../bad"`, 1),
		strings.Replace(body, `"牛奶"`, `" "`, 1), body[:len(body)-1] + `,"user_id":2}`, body + `{}`,
	} {
		call(owner.ID, "POST", "/inventory/items", invalid, 400)
	}
	call(other.ID, "POST", "/inventory/categories", fmt.Sprintf(`{"name":"foreign-parent","parent_id":%q,"kind":"food","sort_order":0,"request_id":"foreign-parent"}`, catID), 400)
	call(other.ID, "PUT", "/inventory/categories/"+catID, `{"name":"foreign","parent_id":null,"kind":"food","sort_order":0,"archived":false,"version":1}`, 404)
	child := call(owner.ID, "POST", "/inventory/categories", fmt.Sprintf(`{"name":"奶类","parent_id":%q,"kind":"food","appearance":null,"sort_order":2,"request_id":"milk-category"}`, catID), 201)
	call(owner.ID, "POST", "/inventory/categories", fmt.Sprintf(`{"name":"三级","parent_id":%q,"kind":"food","sort_order":0,"request_id":"third-level"}`, child["id"]), 400)
	call(owner.ID, "POST", "/inventory/categories", fmt.Sprintf(`{"name":"错类型","parent_id":%q,"kind":"daily","sort_order":0,"request_id":"wrong-kind"}`, catID), 400)
	call(owner.ID, "PUT", "/inventory/categories/"+catID, fmt.Sprintf(`{"name":"环","parent_id":%q,"kind":"food","sort_order":0,"archived":false,"version":1}`, child["id"]), 400)
	call(owner.ID, "PUT", "/inventory/categories/"+catID, `{"name":"已归档","parent_id":null,"kind":"food","sort_order":0,"archived":true,"version":1}`, 200)
	call(owner.ID, "PUT", "/inventory/categories/"+catID, `{"name":"已归档","parent_id":null,"kind":"food","sort_order":0,"archived":true,"version":1}`, 409)
	snap := call(owner.ID, "GET", "/inventory", "", 200)
	if len(snap["items"].([]any)) != 1 || snap["items"].([]any)[0].(map[string]any)["category_id"] != catID {
		t.Fatal("archive lost facts or references")
	}
	otherSnap := call(other.ID, "GET", "/inventory", "", 200)
	if len(otherSnap["items"].([]any)) != 0 {
		t.Fatal("cross user read")
	}
}

func TestInventoryRejectsAllExistingAPITokens(t *testing.T) {
	_, _, repos, owner, _ := newCatalogHandlerFixture(t)
	for _, path := range []struct{ method, path string }{
		{"GET", "/api/v1/inventory"}, {"POST", "/api/v1/inventory/initialize"}, {"POST", "/api/v1/inventory/items"},
		{"PUT", "/api/v1/inventory/items/id"}, {"POST", "/api/v1/inventory/items/id/batches"}, {"PUT", "/api/v1/inventory/items/id/batches/bid"},
		{"POST", "/api/v1/inventory/categories"}, {"PUT", "/api/v1/inventory/categories/id"}, {"DELETE", "/api/v1/inventory/categories/id"},
	} {
		r := gin.New()
		r.Use(func(c *gin.Context) {
			c.Set("userID", owner.ID)
			c.Set("authPrincipal", authz.Principal{UserID: owner.ID, CredentialType: authz.CredentialAPIToken, Scopes: authz.AllowedAPITokenScopes})
		}, middleware.EnforceAPITokenScopes())
		NewInventoryHandler(service.NewInventoryService(repos.User.DB())).RegisterRoutes(r.Group("/api/v1/inventory"))
		w := performCatalogRequest(r, path.method, path.path, `{}`)
		if w.Code != 403 {
			t.Fatalf("existing tokens unexpectedly allowed %s %s: %d", path.method, path.path, w.Code)
		}
	}
}

func TestInventoryCategoryCreateRequestIsIdempotent(t *testing.T) {
	_, _, repos, u, _ := newCatalogHandlerFixture(t)
	r := gin.New()
	r.Use(func(c *gin.Context) { c.Set("userID", u.ID) })
	NewInventoryHandler(service.NewInventoryService(repos.User.DB())).RegisterRoutes(r.Group("/inventory"))
	body := `{"name":"特殊蔬菜","parent_id":null,"kind":"food","appearance":{"kind":"icon","value":"game-icons:carrot","color":"#007aff"},"sort_order":0,"request_id":"category-request-1"}`
	first := performCatalogRequest(r, "POST", "/inventory/categories", body)
	assertHandlerStatus(t, first, 201)
	second := performCatalogRequest(r, "POST", "/inventory/categories", body)
	assertHandlerStatus(t, second, 201)
	if first.Body.String() != second.Body.String() {
		t.Fatal("category retry created a different category")
	}
	assertHandlerStatus(t, performCatalogRequest(r, "POST", "/inventory/categories", strings.Replace(body, "特殊蔬菜", "改名", 1)), 409)
}

func TestInventoryStrictJSONRejectsAmbiguousObjects(t *testing.T) {
	_, _, repos, u, _ := newCatalogHandlerFixture(t)
	r := gin.New()
	r.Use(func(c *gin.Context) { c.Set("userID", u.ID) })
	NewInventoryHandler(service.NewInventoryService(repos.User.DB())).RegisterRoutes(r.Group("/inventory"))
	for _, body := range []string{`null`, `{"name":"first","name":"last","kind":"food","sort_order":0,"request_id":"dupe"}`, `{"name":"valid","kind":"food","sort_order":0,"request_id":"nested-dupe","appearance":{"kind":"icon","value":"mdi:carrot","value":"game-icons:carrot","color":"#007aff"}}`} {
		path := "/inventory/categories"
		if body == "null" {
			path = "/inventory/initialize"
		}
		assertHandlerStatus(t, performCatalogRequest(r, "POST", path, body), 400)
	}
}

// Deletion must not unlink items (including archived ones), remove a parent,
// bypass ownership/version checks, or resurrect via an old create request.
func TestInventoryCategoryCRUDAndProtectedDelete(t *testing.T) {
	_, _, repos, owner, other := newCatalogHandlerFixture(t)
	s := service.NewInventoryService(repos.User.DB())
	user := owner.ID
	r := gin.New()
	r.Use(func(c *gin.Context) { c.Set("userID", user) })
	NewInventoryHandler(s).RegisterRoutes(r.Group("/inventory"))
	call := func(method, path, body string, status int) map[string]any {
		t.Helper()
		w := performCatalogRequest(r, method, "/inventory"+path, body)
		assertHandlerStatus(t, w, status)
		var result struct {
			Data map[string]any `json:"data"`
		}
		_ = json.Unmarshal(w.Body.Bytes(), &result)
		return result.Data
	}
	body := `{"name":"冷藏","parent_id":null,"kind":"food","appearance":null,"sort_order":2,"request_id":"delete-category"}`
	cat := call("POST", "/categories", body, 201)
	id := cat["id"].(string)
	path := "/categories/" + id
	user = other.ID
	call("DELETE", path, `{"version":1}`, 404)
	user = owner.ID
	for _, invalid := range []string{`{}`, `{"version":0}`, `{"version":-1}`, `{"version":1,"user_id":1}`, `{"version":1,"version":2}`} {
		call("DELETE", path, invalid, 400)
	}
	call("PUT", path, `{"name":"冷藏食品","parent_id":null,"kind":"food","appearance":null,"sort_order":1,"archived":false,"version":1}`, 200)
	call("DELETE", path, `{"version":1}`, 409)
	call("DELETE", path, `{"version":2}`, 200)
	call("DELETE", path, `{"version":2}`, 404)
	call("POST", "/categories", body, 404)
	if got := call("GET", "", "", 200); len(got["categories"].([]any)) != 0 {
		t.Fatal("deleted category was resurrected")
	}

	parent := call("POST", "/categories", strings.Replace(body, "delete-category", "parent-category", 1), 201)
	pid := parent["id"].(string)
	child := call("POST", "/categories", fmt.Sprintf(`{"name":"奶类","parent_id":%q,"kind":"food","sort_order":0,"request_id":"child-category"}`, pid), 201)
	cid := child["id"].(string)
	call("PUT", "/categories/"+cid, fmt.Sprintf(`{"name":"奶类","parent_id":%q,"kind":"food","sort_order":0,"archived":true,"version":1}`, pid), 200)
	call("DELETE", "/categories/"+pid, `{"version":1}`, 409)
	call("DELETE", "/categories/"+cid, `{"version":2}`, 200)
	item := call("POST", "/items", fmt.Sprintf(`{"name":"牛奶","category_id":%q,"batch":{"status":"have"},"request_id":"referenced-item"}`, pid), 201)
	call("DELETE", "/categories/"+pid, `{"version":1}`, 409)
	call("PUT", "/items/"+item["id"].(string), fmt.Sprintf(`{"name":"牛奶","category_id":%q,"archived":true,"version":1}`, pid), 200)
	call("DELETE", "/categories/"+pid, `{"version":1}`, 409)
	got := call("GET", "", "", 200)
	if len(got["categories"].([]any)) != 1 || got["items"].([]any)[0].(map[string]any)["category_id"] != pid {
		t.Fatal("protected delete changed references")
	}
}
