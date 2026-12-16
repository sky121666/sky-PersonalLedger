package service

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/sky/personal-ledger/internal/database"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/repository"
	"gorm.io/gorm"
)

func TestFamilyReportPassLifecycle(t *testing.T) {
	s, r, u := newFamilyMemberTestService(t)
	s.WithCategoryRepository(r.Category)
	m, err := s.Create(u, CreateFamilyMemberRequest{Name: "A", Relationship: "private"})
	if err != nil {
		t.Fatal(err)
	}
	issue := func() string {
		t.Helper()
		before := time.Now()
		g, e := s.IssueReportPass(m.ID, u, "2026-05")
		if e != nil {
			t.Fatal(e)
		}
		raw, e := base64.RawURLEncoding.Strict().DecodeString(g.Pass)
		if e != nil || len(raw) != 32 || len(g.Pass) != 43 || s.reportPasses.grants[sha256.Sum256(raw)] == nil || g.ExpiresAt.Before(before.Add(10*time.Minute)) || g.ExpiresAt.After(time.Now().Add(10*time.Minute)) {
			t.Fatal("invalid grant")
		}
		return g.Pass
	}
	reject := func(p string) {
		t.Helper()
		if report, e := s.ReadSharedReport(p); report != nil || e != ErrInvalidFamilyReportPass {
			t.Fatal("expected uniform rejection")
		}
	}
	for _, month := range []string{"", "2026", "0000-01", "2026-13", "2026-5", " 2026-05"} {
		if _, e := s.IssueReportPass(m.ID, u, month); e != ErrInvalidReportMonth {
			t.Fatal("accepted invalid month")
		}
	}
	old := issue()
	p := issue()
	reject(old)
	if _, e := NewFamilyMemberService(r.FamilyMember, r.Transaction).WithCategoryRepository(r.Category).ReadSharedReport(p); e != ErrInvalidFamilyReportPass {
		t.Fatal("shared across instances")
	}
	if _, e := s.IssueReportPass(m.ID, u+1, "2026-05"); e != ErrFamilyMemberNotFound {
		t.Fatal("foreign issue")
	}
	if e := s.RevokeReportPass(m.ID, u+1); e != ErrFamilyMemberNotFound {
		t.Fatal("foreign revoke")
	}
	var wins atomic.Int32
	var wg sync.WaitGroup
	for range 32 {
		wg.Go(func() {
			report, e := s.ReadSharedReport(p)
			if e == nil && report != nil {
				wins.Add(1)
			} else if e != ErrInvalidFamilyReportPass || report != nil {
				t.Error("wrong rejection")
			}
		})
	}
	wg.Wait()
	if wins.Load() != 1 {
		t.Fatalf("successful claims = %d", wins.Load())
	}
	reject(p)
	p = issue()
	for range 2 {
		if e := s.RevokeReportPass(m.ID, u); e != nil {
			t.Fatal(e)
		}
	}
	reject(p)
	p = issue()
	for _, g := range s.reportPasses.grants {
		g.expires = time.Now()
	}
	reject(p)
	p = issue()
	if _, e := s.Update(m.ID, u, UpdateFamilyMemberRequest{Name: m.Name, Relationship: "changed"}); e != nil {
		t.Fatal(e)
	}
	reject(p)
	p = issue()
	if e := s.Delete(m.ID, u); e != nil {
		t.Fatal(e)
	}
	reject(p)
	if _, e := s.IssueReportPass(m.ID, u, "2026-05"); e != ErrFamilyMemberNotFound {
		t.Fatal("disabled member")
	}
}

func TestFamilyReportPassScopeAndSnapshot(t *testing.T) {
	s, r, u := newFamilyMemberTestService(t)
	s.WithCategoryRepository(r.Category)
	m, e := s.Create(u, CreateFamilyMemberRequest{Name: "A", Relationship: "private"})
	if e != nil {
		t.Fatal(e)
	}
	category := model.Category{ID: "food", Name: "餐饮", UserID: u, Type: "expense"}
	if e = r.Category.Create(&category); e != nil {
		t.Fatal(e)
	}
	accountID := createAccountForTest(t, r, u, 500)
	other, e := s.Create(u, CreateFamilyMemberRequest{Name: "B"})
	if e != nil {
		t.Fatal(e)
	}
	foreign := model.User{Username: "foreign", PasswordHash: "hash"}
	if e = r.User.Create(&foreign); e != nil {
		t.Fatal(e)
	}
	add := func(id, kind, member, date string, owner uint) {
		createSummaryRawTransaction(t, r, model.Transaction{ID: id, AccountID: accountID, UserID: owner, Type: kind, MemberID: &member, CategoryID: &category.ID, TransactionDate: mustSummaryDate(t, date), Amount: 12.34, Remark: "private"})
	}
	add("one", "expense", m.ID, "2026-05-01", u)
	add("two", "expense", m.ID, "2026-05-02", u)
	add("income", "income", m.ID, "2026-05-01", u)
	add("other", "expense", other.ID, "2026-05-01", u)
	add("foreign", "expense", m.ID, "2026-05-01", foreign.ID)
	add("next", "expense", m.ID, "2026-06-01", u)
	g, e := s.IssueReportPass(m.ID, u, "2026-05")
	if e != nil {
		t.Fatal(e)
	}
	report, e := s.ReadSharedReport(g.Pass)
	if e != nil {
		t.Fatal(e)
	}
	b, e := json.Marshal(report)
	if e != nil || string(b) != `{"name":"A","month":"2026-05","expense_total":24.68,"count":2,"categories":[{"name":"餐饮","amount":24.68,"count":2}]}` {
		t.Fatalf("unexpected scope %s", b)
	}
	g, e = s.IssueReportPass(m.ID, u, "2026-05")
	if e != nil {
		t.Fatal(e)
	}
	add("new", "expense", m.ID, "2026-05-03", u)
	if report, e = s.ReadSharedReport(g.Pass); report != nil || e != ErrInvalidFamilyReportPass {
		t.Fatal("changed report accepted")
	}
}

func TestFamilyReportPassRevokeDuringClaim(t *testing.T) {
	db, err := database.Init(filepath.Join(t.TempDir(), "claims.db"))
	if err != nil {
		t.Fatal(err)
	}
	r := repository.NewRepositories(db)
	u := model.User{Username: "owner", PasswordHash: "hash"}
	if err = r.User.Create(&u); err != nil {
		t.Fatal(err)
	}
	s := NewFamilyMemberService(r.FamilyMember, r.Transaction).WithCategoryRepository(r.Category)
	m, err := s.Create(u.ID, CreateFamilyMemberRequest{Name: "A"})
	if err != nil {
		t.Fatal(err)
	}
	g, err := s.IssueReportPass(m.ID, u.ID, "2026-05")
	if err != nil {
		t.Fatal(err)
	}
	started, resume := make(chan struct{}), make(chan struct{})
	release := sync.OnceFunc(func() { close(resume) })
	defer release()
	if err = db.Callback().Query().Before("gorm:query").Register("test:pause_report", func(tx *gorm.DB) {
		if tx.Statement.Table == "transactions" {
			close(started)
			<-resume
		}
	}); err != nil {
		t.Fatal(err)
	}
	result := make(chan error, 1)
	go func() { _, err := s.ReadSharedReport(g.Pass); result <- err }()
	select {
	case <-started:
	case <-time.After(5 * time.Second):
		t.Fatal("claim did not start")
	}
	revoked := make(chan error, 1)
	go func() { revoked <- s.RevokeReportPass(m.ID, u.ID) }()
	select {
	case e := <-revoked:
		if e != nil {
			t.Fatal(e)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("revocation blocked by claim")
	}
	release()
	if e := <-result; e != ErrInvalidFamilyReportPass {
		t.Fatal("in-flight claim survived revoke")
	}
}
