package service

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"slices"
	"sort"
	"sync"
	"time"

	"github.com/sky/personal-ledger/internal/money"
)

const maxFamilyReportPasses = 256

var ErrInvalidFamilyReportPass = errors.New("invalid report pass")
var ErrInvalidReportMonth = errors.New("invalid report month")
var ErrReportPassCapacity = errors.New("report pass capacity reached")

type FamilyReportPass struct {
	Pass      string    `json:"pass"`
	ExpiresAt time.Time `json:"expires_at"`
}

type SharedFamilyReport struct {
	Name         string                 `json:"name"`
	Month        string                 `json:"month"`
	ExpenseTotal money.Amount           `json:"expense_total"`
	Count        int                    `json:"count"`
	Categories   []SharedFamilyCategory `json:"categories"`
}

type SharedFamilyCategory struct {
	Name   string       `json:"name"`
	Amount money.Amount `json:"amount"`
	Count  int          `json:"count"`
}

type familyReportGrant struct {
	owner   uint
	member  string
	version time.Time
	report  SharedFamilyReport
	expires time.Time
	claimed bool
}

type familyReportPassStore struct {
	mu     sync.Mutex
	grants map[[32]byte]*familyReportGrant
}

// Called with mu held. Replacement and revocation also cancel in-flight claims.
func (store *familyReportPassStore) remove(owner uint, member string, now time.Time) {
	for key, g := range store.grants {
		if !now.Before(g.expires) || (g.owner == owner && g.member == member) {
			delete(store.grants, key)
		}
	}
}

func (s *FamilyMemberService) IssueReportPass(id string, owner uint, month string) (*FamilyReportPass, error) {
	if len(month) != 7 || month[:4] == "0000" {
		return nil, ErrInvalidReportMonth
	}
	if _, err := time.Parse("2006-01", month); err != nil {
		return nil, ErrInvalidReportMonth
	}
	g, err := s.reportSnapshot(id, owner, month)
	if err != nil {
		return nil, err
	}
	var raw [32]byte
	if _, err = rand.Read(raw[:]); err != nil {
		return nil, err
	}
	key := sha256.Sum256(raw[:])
	store := &s.reportPasses
	store.mu.Lock()
	defer store.mu.Unlock()
	now := time.Now()
	store.remove(owner, id, now)
	if len(store.grants) >= maxFamilyReportPasses {
		return nil, ErrReportPassCapacity
	}
	if store.grants == nil {
		store.grants = make(map[[32]byte]*familyReportGrant)
	}
	g.expires = now.Add(10 * time.Minute)
	store.grants[key] = g
	return &FamilyReportPass{Pass: base64.RawURLEncoding.EncodeToString(raw[:]), ExpiresAt: g.expires.UTC()}, nil
}

func (s *FamilyMemberService) RevokeReportPass(id string, owner uint) error {
	if owner == 0 || id == "" {
		return ErrFamilyMemberNotFound
	}
	member, err := s.GetByID(id, owner)
	if err != nil {
		return err
	}
	store := &s.reportPasses
	store.mu.Lock()
	defer store.mu.Unlock()
	store.remove(owner, member.ID, time.Now())
	return nil
}

func (s *FamilyMemberService) ReadSharedReport(pass string) (*SharedFamilyReport, error) {
	if len(pass) != 43 {
		return nil, ErrInvalidFamilyReportPass
	}
	raw, err := base64.RawURLEncoding.Strict().DecodeString(pass)
	if err != nil || len(raw) != 32 {
		return nil, ErrInvalidFamilyReportPass
	}
	key := sha256.Sum256(raw)
	store := &s.reportPasses
	store.mu.Lock()
	g := store.grants[key]
	if g != nil && !time.Now().Before(g.expires) {
		delete(store.grants, key)
		g = nil
	}
	if g == nil || g.claimed {
		store.mu.Unlock()
		return nil, ErrInvalidFamilyReportPass
	}
	g.claimed = true
	store.mu.Unlock()

	// Never hold the store lock during I/O. Burn the claim even on read failure.
	current, err := s.reportSnapshot(g.member, g.owner, g.report.Month)
	store.mu.Lock()
	defer store.mu.Unlock()
	if store.grants[key] != g {
		return nil, ErrInvalidFamilyReportPass
	}
	delete(store.grants, key)
	if err != nil || !time.Now().Before(g.expires) || !g.version.Equal(current.version) ||
		g.report.Name != current.report.Name || g.report.ExpenseTotal != current.report.ExpenseTotal ||
		g.report.Count != current.report.Count || !slices.Equal(g.report.Categories, current.report.Categories) {
		return nil, ErrInvalidFamilyReportPass
	}
	return &g.report, nil
}

func (s *FamilyMemberService) reportSnapshot(id string, owner uint, month string) (*familyReportGrant, error) {
	if owner == 0 || id == "" || len(id) > 36 {
		return nil, ErrFamilyMemberNotFound
	}
	m, err := s.GetByID(id, owner)
	if err != nil {
		return nil, err
	}
	if !m.IsEnabled || m.ID != id {
		return nil, ErrFamilyMemberNotFound
	}
	if s.txRepo == nil || s.categoryRepo == nil {
		return nil, errors.New("report repositories unavailable")
	}
	period, err := statisticsDateRange(month, "month")
	if err != nil {
		return nil, err
	}
	sums, err := s.txRepo.SumExpenseByMemberAndCategory(owner, period.Start, period.End)
	if err != nil {
		return nil, err
	}
	categories, err := s.categoryRepo.GetByUserID(owner, "expense")
	if err != nil {
		return nil, err
	}
	names := make(map[string]string, len(categories))
	for _, cat := range categories {
		names[cat.ID] = cat.Name
	}
	report := SharedFamilyReport{Name: m.Name, Month: month, Categories: []SharedFamilyCategory{}}
	// Bound retained data even on databases that do not enforce varchar lengths.
	remaining := 64*1024 - len(m.Name)
	if remaining < 0 {
		return nil, ErrReportPassCapacity
	}
	for _, sum := range sums {
		if sum.MemberID != id {
			continue
		}
		name := names[sum.CategoryID]
		if name == "" {
			name = "未分类"
		}
		remaining -= len(name) + 64
		if remaining < 0 {
			return nil, ErrReportPassCapacity
		}
		report.ExpenseTotal, err = report.ExpenseTotal.AddChecked(sum.Total)
		if err != nil {
			return nil, err
		}
		report.Count += sum.Count
		report.Categories = append(report.Categories, SharedFamilyCategory{Name: name, Amount: sum.Total, Count: sum.Count})
	}
	sort.Slice(report.Categories, func(i, j int) bool {
		a, b := report.Categories[i], report.Categories[j]
		if a.Amount != b.Amount {
			return a.Amount > b.Amount
		}
		if a.Name != b.Name {
			return a.Name < b.Name
		}
		return a.Count > b.Count
	})
	latest, err := s.GetByID(id, owner)
	if err != nil {
		return nil, err
	}
	if !latest.IsEnabled || !latest.UpdatedAt.Equal(m.UpdatedAt) || latest.Name != m.Name {
		return nil, ErrFamilyMemberNotFound
	}
	return &familyReportGrant{owner: owner, member: id, version: m.UpdatedAt, report: report}, nil
}
