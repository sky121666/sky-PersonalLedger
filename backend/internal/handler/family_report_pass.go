package handler

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net"
	"net/http"
	"net/netip"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/sky/personal-ledger/internal/authz"
	"github.com/sky/personal-ledger/internal/middleware"
	"github.com/sky/personal-ledger/internal/service"
	"github.com/sky/personal-ledger/pkg/response"
)

func reportProxyRanges(configured string) []netip.Prefix {
	var networks []netip.Prefix
	for _, item := range strings.Split(configured, ",") {
		item = strings.TrimSpace(item)
		if prefix, err := netip.ParsePrefix(item); err == nil {
			networks = append(networks, prefix)
		} else if ip, err := netip.ParseAddr(item); err == nil {
			ip = ip.Unmap()
			networks = append(networks, netip.PrefixFrom(ip, ip.BitLen()))
		}
	}
	return networks
}

func (h *FamilyHandler) secureReportRequest(c *gin.Context) bool {
	c.Header("Cache-Control", "no-store")
	r := c.Request
	if r.TLS != nil {
		return true
	}
	peer, _, _ := net.SplitHostPort(r.RemoteAddr)
	// Only the explicitly configured, immediate reverse proxy may assert
	// TLS termination. Multiple or ambiguous forwarded protocols fail closed.
	if protocols := r.Header.Values("X-Forwarded-Proto"); len(protocols) == 1 && strings.EqualFold(strings.TrimSpace(protocols[0]), "https") {
		if ip, err := netip.ParseAddr(peer); err == nil {
			for _, network := range h.reportProxies {
				if network.Contains(ip.Unmap()) {
					return true
				}
			}
		}
	}
	host := r.Host
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	localHost := strings.EqualFold(host, "localhost") || net.ParseIP(strings.Trim(host, "[]")).IsLoopback()
	if localHost && net.ParseIP(peer).IsLoopback() && net.ParseIP(c.ClientIP()).IsLoopback() {
		return true
	}
	response.Forbidden(c, "secure connection required")
	return false
}

func (h *FamilyHandler) reportOwner(c *gin.Context) uint {
	if !h.secureReportRequest(c) {
		return 0
	}
	p, ok := middleware.GetPrincipal(c)
	if !ok || p.CredentialType != authz.CredentialJWT || p.UserID == 0 || p.UserID != c.GetUint("userID") {
		response.Forbidden(c, "owner login required")
		return 0
	}
	return p.UserID
}

// Exactly one case-sensitive string field. A map or struct decoder silently
// accepts duplicate keys, including escaped spellings.
func reportField(c *gin.Context, field string) (string, bool) {
	r := c.Request
	media, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || media != "application/json" || r.URL.RawQuery != "" || r.ContentLength > 256 {
		return "", false
	}
	body, err := io.ReadAll(http.MaxBytesReader(c.Writer, r.Body, 256))
	if err != nil {
		return "", false
	}
	d := json.NewDecoder(bytes.NewReader(body))
	for _, want := range []any{json.Delim('{'), field} {
		if tok, err := d.Token(); err != nil || tok != want {
			return "", false
		}
	}
	var value string
	if d.Decode(&value) != nil || value == "" {
		return "", false
	}
	if tok, err := d.Token(); err != nil || tok != json.Delim('}') {
		return "", false
	}
	_, err = d.Token()
	return value, err == io.EOF
}

func (h *FamilyHandler) IssueReportPass(c *gin.Context) {
	owner := h.reportOwner(c)
	if owner == 0 {
		return
	}
	month, ok := reportField(c, "month")
	if !ok {
		response.BadRequest(c, "invalid month")
		return
	}
	grant, err := h.memberService.IssueReportPass(c.Param("id"), owner, month)
	switch {
	case errors.Is(err, service.ErrInvalidReportMonth):
		response.BadRequest(c, "invalid month")
	case errors.Is(err, service.ErrReportPassCapacity):
		response.Error(c, http.StatusServiceUnavailable, 50300, "report unavailable")
	case err != nil:
		writeFamilyMemberError(c, err)
	default:
		response.Success(c, grant)
	}
}

func (h *FamilyHandler) RevokeReportPass(c *gin.Context) {
	owner := h.reportOwner(c)
	if owner == 0 {
		return
	}
	if c.Request.ContentLength != 0 || c.Request.URL.RawQuery != "" || len(c.Request.TransferEncoding) != 0 {
		response.BadRequest(c, "invalid request")
		return
	}
	if err := h.memberService.RevokeReportPass(c.Param("id"), owner); err != nil {
		writeFamilyMemberError(c, err)
		return
	}
	response.Success(c, gin.H{"revoked": true})
}

func (h *FamilyHandler) ReadSharedReport(c *gin.Context) {
	if !h.secureReportRequest(c) {
		return
	}
	if pass, ok := reportField(c, "pass"); ok {
		if report, err := h.memberService.ReadSharedReport(pass); err == nil {
			response.Success(c, report)
			return
		}
	}
	response.NotFound(c, "invalid report pass")
}
