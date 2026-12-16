package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
)

func TestOfflineEntryServesOnlyShippedFilesBehindEntryCheck(t *testing.T) {
	webPath := t.TempDir()
	writeServerWebFixture(t, webPath, "index.html", "SPA")
	for _, file := range []string{"entry.html", "entry.css", "entry.js", "worker.js", "other.js"} {
		writeServerWebFixture(t, webPath, "ledger-offline/"+file, file)
	}
	svc := newServerSystemService(t)
	if err := svc.SetEntryPath("/demo-entry"); err != nil {
		t.Fatal(err)
	}
	router := gin.New()
	setupStaticFiles(router, webPath, svc, "test-cookie-secret")
	get := func(path string, cookie *http.Cookie) *httptest.ResponseRecorder {
		r := httptest.NewRequest(http.MethodGet, path, nil)
		if cookie != nil {
			r.AddCookie(cookie)
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, r)
		return w
	}
	cookies := get("/demo-entry", nil).Result().Cookies()
	if len(cookies) != 1 {
		t.Fatal("missing entry cookie")
	}
	for _, file := range []string{"entry.html", "entry.css", "entry.js", "worker.js"} {
		path := "/ledger-offline/" + file
		if get(path, nil).Code != 404 {
			t.Fatal("entry check must apply to " + file)
		}
		w := get(path, cookies[0])
		if w.Code != 200 || w.Body.String() != file || w.Header().Get("Cache-Control") != "no-cache" {
			t.Fatalf("unexpected response to %s: %d %q", path, w.Code, w.Body.String())
		}
	}
	if get("/ledger-offline/other.js", cookies[0]).Code != 404 {
		t.Fatal("unexpected static file")
	}
}

func TestWebCacheRevalidatesDocumentsAndMutableAssets(t *testing.T) {
	gin.SetMode(gin.TestMode)
	webPath := t.TempDir()
	for _, name := range []string{"index.html", "manifest.json", "favicon.svg", "assets/settings.js"} {
		writeServerWebFixture(t, webPath, name, "fixture")
		// ServeContent must have a past, second-precision validator.
		stamp := time.Unix(1700000000, 0)
		if err := os.Chtimes(filepath.Join(webPath, name), stamp, stamp); err != nil {
			t.Fatal(err)
		}
	}
	router := gin.New()
	setupStaticFiles(router, webPath, newServerSystemService(t), "test-cookie-secret")
	for _, path := range []string{"/", "/inventory", "/manifest.json", "/favicon.svg", "/assets/settings.js"} {
		t.Run(path, func(t *testing.T) {
			if path == "/" || path == "/inventory" {
				writeServerWebFixture(t, webPath, "index.html", "fixture")
				stamp := time.Unix(1700000000, 0)
				if err := os.Chtimes(filepath.Join(webPath, "index.html"), stamp, stamp); err != nil {
					t.Fatal(err)
				}
			}
			first := httptest.NewRecorder()
			router.ServeHTTP(first, httptest.NewRequest(http.MethodGet, path, nil))
			if first.Code != http.StatusOK || first.Header().Get("Cache-Control") != "no-cache" {
				t.Fatalf("status=%d, cache=%q", first.Code, first.Header().Get("Cache-Control"))
			}
			validator := first.Header().Get("ETag")
			if validator == "" {
				t.Fatal("missing revalidation validator")
			}
			request := httptest.NewRequest(http.MethodGet, path, nil)
			request.Header.Set("If-None-Match", validator)
			cached := httptest.NewRecorder()
			router.ServeHTTP(cached, request)
			if cached.Code != http.StatusNotModified || cached.Body.Len() != 0 {
				t.Fatalf("conditional status=%d, body bytes=%d", cached.Code, cached.Body.Len())
			}
			// A newer document must be delivered to a client with an old validator.
			if path == "/" || path == "/inventory" {
				writeServerWebFixture(t, webPath, "index.html", "updated release")
				updated := httptest.NewRecorder()
				router.ServeHTTP(updated, request)
				if updated.Code != http.StatusOK || updated.Body.String() != "updated release" {
					t.Fatalf("stale document reused: status=%d", updated.Code)
				}
			}
		})
	}
}

func TestWebCacheUsesFingerprintsWithoutCachingDeniedOrMissingFiles(t *testing.T) {
	gin.SetMode(gin.TestMode)
	webPath := t.TempDir()
	writeServerWebFixture(t, webPath, "index.html", "fixture")
	writeServerWebFixture(t, webPath, ".vite/manifest.json", `{
		"entry": {"file": "assets/InventoryView-DAe3AR7_.js", "css": ["assets/index-Ab3_Df92.css"]}
	}`)
	for _, name := range []string{"InventoryView-DAe3AR7_.js", "index-Ab3_Df92.css"} {
		writeServerWebFixture(t, webPath, "assets/"+name, "build fixture")
	}
	systemService := newServerSystemService(t)
	router := gin.New()
	setupStaticFiles(router, webPath, systemService, "test-cookie-secret")
	for _, path := range []string{"/assets/InventoryView-DAe3AR7_.js", "/assets/index-Ab3_Df92.css"} {
		response := httptest.NewRecorder()
		router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, path, nil))
		if response.Code != http.StatusOK || response.Header().Get("Cache-Control") != "private, max-age=31536000, immutable" {
			t.Fatalf("%s: status=%d, cache=%q", path, response.Code, response.Header().Get("Cache-Control"))
		}
	}
	missing := httptest.NewRecorder()
	router.ServeHTTP(missing, httptest.NewRequest(http.MethodGet, "/assets/missing-Ab3_Df92.js", nil))
	if missing.Code != http.StatusNotFound || missing.Header().Get("Cache-Control") != "" {
		t.Fatalf("missing asset cached: status=%d cache=%q", missing.Code, missing.Header().Get("Cache-Control"))
	}
	if err := systemService.SetEntryPath("/private-entry"); err != nil {
		t.Fatal(err)
	}
	denied := httptest.NewRecorder()
	router.ServeHTTP(denied, httptest.NewRequest(http.MethodGet, "/assets/InventoryView-DAe3AR7_.js", nil))
	if denied.Code != http.StatusNotFound || denied.Header().Get("Cache-Control") != "" {
		t.Fatalf("entry access changed: status=%d cache=%q", denied.Code, denied.Header().Get("Cache-Control"))
	}
}

func TestWebCacheDoesNotTrustHyphenatedNamesWithoutManifest(t *testing.T) {
	gin.SetMode(gin.TestMode)
	root := t.TempDir()
	for _, name := range []string{"settings-production.js", "app-settings.js", "theme-previewed.css", "app-Ab3_Df92.js"} {
		writeServerWebFixture(t, root, "assets/"+name, "mutable fixture")
	}
	router := gin.New()
	setupStaticFiles(router, root, newServerSystemService(t), "test-cookie-secret")
	for _, name := range []string{"settings-production.js", "app-settings.js", "theme-previewed.css", "app-Ab3_Df92.js"} {
		response := httptest.NewRecorder()
		router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/assets/"+name, nil))
		if response.Code != http.StatusOK || response.Header().Get("Cache-Control") != "no-cache" {
			t.Fatalf("unverified asset %s cached: status=%d cache=%q", name, response.Code, response.Header().Get("Cache-Control"))
		}
	}
}

func TestWebCacheDocumentUpdatesWithSameOrOlderTimestamp(t *testing.T) {
	gin.SetMode(gin.TestMode)
	root := t.TempDir()
	index := filepath.Join(root, "index.html")
	writeServerWebFixture(t, root, "index.html", "original release")
	stamp := time.Unix(1700000000, 0)
	if err := os.Chtimes(index, stamp, stamp); err != nil {
		t.Fatal(err)
	}
	router := gin.New()
	setupStaticFiles(router, root, newServerSystemService(t), "test-cookie-secret")
	first := httptest.NewRecorder()
	router.ServeHTTP(first, httptest.NewRequest(http.MethodGet, "/", nil))
	for _, modified := range []time.Time{stamp, stamp.Add(-time.Hour)} {
		writeServerWebFixture(t, root, "index.html", "changed release")
		if err := os.Chtimes(index, modified, modified); err != nil {
			t.Fatal(err)
		}
		request := httptest.NewRequest(http.MethodGet, "/", nil)
		request.Header.Set("If-Modified-Since", stamp.UTC().Format(http.TimeFormat))
		if etag := first.Header().Get("ETag"); etag != "" {
			request.Header.Set("If-None-Match", etag)
		}
		response := httptest.NewRecorder()
		router.ServeHTTP(response, request)
		if response.Code != http.StatusOK || response.Body.String() != "changed release" {
			t.Fatalf("stale HTML on same/older timestamp: status=%d body=%q", response.Code, response.Body.String())
		}
	}
}
