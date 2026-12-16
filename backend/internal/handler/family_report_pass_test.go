package handler

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/sky/personal-ledger/internal/authz"
	"github.com/sky/personal-ledger/internal/service"
)

func TestReportUsesOnlyConfiguredTLSProxy(t *testing.T) {
	h := &FamilyHandler{reportProxies: reportProxyRanges("192.0.2.4, 2001:db8:1::/64")}
	for _, tc := range []struct {
		peer      string
		protocols []string
		allowed   bool
	}{
		{"192.0.2.4:123", []string{"https"}, true},
		{"[2001:db8:1::1]:123", []string{"https"}, true},
		{"192.0.2.5:123", []string{"https"}, false},
		{"192.0.2.4:123", []string{"https", "http"}, false},
		{"192.0.2.4:123", []string{"http"}, false},
	} {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Request = httptest.NewRequest("POST", "http://ledger.example/family/shared-report", nil)
		c.Request.RemoteAddr = tc.peer
		for _, proto := range tc.protocols {
			c.Request.Header.Add("X-Forwarded-Proto", proto)
		}
		if h.secureReportRequest(c) != tc.allowed {
			t.Errorf("unexpected transport decision for %q %v", tc.peer, tc.protocols)
		}
	}
}

func TestFamilyReportPassHTTP(t *testing.T) {
	h, u := newFamilyMemberTestHandler(t)
	m, e := h.memberService.Create(u, service.CreateFamilyMemberRequest{Name: "A"})
	if e != nil {
		t.Fatal(e)
	}
	owner := authz.Principal{UserID: u, CredentialType: authz.CredentialJWT}
	var anonymous authz.Principal
	const month = `{"month":"2026-05"}`
	call := func(action, body string, p authz.Principal, want int) string {
		t.Helper()
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		method, url := "POST", "https://example.test/"
		if action == "delete" {
			method = "DELETE"
		}
		if action == "unsafe" {
			url = "http://example.test/"
		}
		if action == "local" {
			url = "http://localhost:30550/"
		}
		c.Request = httptest.NewRequest(method, url, strings.NewReader(body))
		if action == "local" {
			c.Request.RemoteAddr = "127.0.0.1:4567"
		}
		c.Request.Header.Set("Content-Type", "application/json; charset=utf-8")
		c.Request.Header.Set("X-Forwarded-Proto", "https")
		c.Params = gin.Params{{Key: "id", Value: m.ID}}
		if action != "read" {
			c.Set("userID", u)
		}
		if p.CredentialType != "" {
			c.Set("authPrincipal", p)
		}
		switch action {
		case "read":
			h.ReadSharedReport(c)
		case "delete":
			h.RevokeReportPass(c)
		default:
			h.IssueReportPass(c)
		}
		if w.Code != want || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("%s got %d want %d or missing no-store", action, w.Code, want)
		}
		return w.Body.String()
	}
	for _, p := range []authz.Principal{anonymous, {UserID: u, CredentialType: authz.CredentialAPIToken}, {UserID: u + 1, CredentialType: authz.CredentialJWT}} {
		call("issue", month, p, 403)
		call("delete", "", p, 403)
	}
	call("unsafe", month, owner, 403)
	call("delete", "{}", owner, 400)
	for _, body := range []string{month + "{}", month + strings.Repeat(" ", 256), `{"month":"2026-05","month":"2026-05"}`, `{"Month":"2026-05"}`, `{"month":"2026-05","user_id":1}`, `{"month":null}`, `{"month":"2026-13"}`} {
		call("issue", body, owner, 400)
	}
	issue := func() string {
		var result struct{ Data service.FamilyReportPass }
		if json.Unmarshal([]byte(call("local", month, owner, 200)), &result) != nil || len(result.Data.Pass) != 43 || result.Data.ExpiresAt.IsZero() {
			t.Fatal("invalid issue response")
		}
		return result.Data.Pass
	}
	pass := issue()
	body := `{"pass":"` + pass + `"}`
	invalid := call("read", "{}", anonymous, 404)
	for _, bad := range []string{body + " null", body + strings.Repeat(" ", 257), `{"pass":"` + pass + `","pa\u0073s":"` + pass + `"}`, `{"pass":"` + pass + `","extra":true}`, `{"pass":"bad"}`} {
		if call("read", bad, anonymous, 404) != invalid {
			t.Fatal("different error")
		}
	}
	if !strings.Contains(call("read", body, anonymous, 200), `"categories":[]`) {
		t.Fatal("expected empty list")
	}
	if call("read", body, anonymous, 404) != invalid {
		t.Fatal("replay error")
	}
	pass = issue()
	if !strings.Contains(call("delete", "", owner, 200), `"revoked":true`) {
		t.Fatal("missing confirmation")
	}
	if call("read", `{"pass":"`+pass+`"}`, anonymous, 404) != invalid {
		t.Fatal("revoked error")
	}
}
