package middleware

import (
	"net/http"
	"testing"

	"github.com/sky/personal-ledger/internal/authz"
)

func TestFinancialReportingAPITokenScopesRemainExplicit(t *testing.T) {
	for _, tc := range []struct {
		method string
		path   string
		scope  string
	}{
		{http.MethodGet, "/api/v1/net-worth", authz.ScopeLedgerRead},
		{http.MethodPost, "/api/v1/net-worth/decisions", authz.ScopeLedgerWrite},
		{http.MethodGet, "/api/v1/budgets/revisions", authz.ScopeLedgerRead},
		{http.MethodPost, "/api/v1/budgets/revisions", authz.ScopeLedgerWrite},
	} {
		t.Run(tc.method+tc.path, func(t *testing.T) {
			actual, allowed := requiredAPITokenScope(tc.method, tc.path)
			if !allowed || actual != tc.scope {
				t.Fatalf("scope = %q allowed=%v, want %q", actual, allowed, tc.scope)
			}
		})
	}
	if _, allowed := requiredAPITokenScope(http.MethodPost, "/api/v1/net-worth-admin"); allowed {
		t.Fatal("scope prefix must not authorize unrelated routes")
	}
}
