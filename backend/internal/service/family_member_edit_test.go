package service

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/sky/personal-ledger/internal/config"
	"github.com/sky/personal-ledger/internal/model"
)

func TestFamilyMemberUpdateAvatarPresence(t *testing.T) {
	for _, test := range []struct {
		name       string
		avatarJSON string
		wantFile   string
	}{
		{name: "omitted_preserves_reference", wantFile: "original.png"},
		{name: "null_preserves_reference", avatarJSON: `,"avatar":null`, wantFile: "original.png"},
		{name: "empty_removes_reference", avatarJSON: `,"avatar":""`},
		{name: "blank_removes_reference", avatarJSON: `,"avatar":"  "`},
		{name: "replacement_updates_reference", avatarJSON: `,"avatar":"  /uploads/%d/avatars/member/replacement.png  "`, wantFile: "replacement.png"},
	} {
		t.Run(test.name, func(t *testing.T) {
			svc, repos, userID := newFamilyMemberTestService(t)
			uploadRoot := t.TempDir()
			svc.WithUploadService(NewUploadService(&config.StorageConfig{UploadPath: uploadRoot}))
			directory := filepath.Join(uploadRoot, fmt.Sprint(userID), "avatars", "member")
			if err := os.MkdirAll(directory, 0700); err != nil {
				t.Fatal(err)
			}
			for _, name := range []string{"original.png", "replacement.png"} {
				if err := os.WriteFile(filepath.Join(directory, name), []byte("synthetic avatar"), 0600); err != nil {
					t.Fatal(err)
				}
			}
			original := fmt.Sprintf("/uploads/%d/avatars/member/original.png", userID)
			member, err := svc.Create(userID, CreateFamilyMemberRequest{Name: "Original", Avatar: original})
			if err != nil {
				t.Fatal(err)
			}

			var req UpdateFamilyMemberRequest
			avatarJSON := test.avatarJSON
			if test.wantFile == "replacement.png" {
				avatarJSON = fmt.Sprintf(avatarJSON, userID)
			}
			if err := json.Unmarshal([]byte(`{"name":"Renamed"`+avatarJSON+`}`), &req); err != nil {
				t.Fatal(err)
			}
			updated, err := svc.Update(member.ID, userID, req)
			if err != nil {
				t.Fatalf("update member: %v", err)
			}
			want := ""
			if test.wantFile != "" {
				want = fmt.Sprintf("/uploads/%d/avatars/member/%s", userID, test.wantFile)
			}
			stored, err := repos.FamilyMember.GetByID(member.ID)
			if err != nil {
				t.Fatal(err)
			}
			if updated.Avatar != want || stored.Avatar != want || stored.Name != "Renamed" {
				t.Errorf("avatar response=%q stored=%q name=%q; want avatar=%q name=Renamed", updated.Avatar, stored.Avatar, stored.Name, want)
			}
			for _, name := range []string{"original.png", "replacement.png"} {
				content, err := os.ReadFile(filepath.Join(directory, name))
				if err != nil || !bytes.Equal(content, []byte("synthetic avatar")) {
					t.Errorf("avatar file %s changed: content=%q err=%v", name, content, err)
				}
			}
		})
	}
}

func TestFamilyMemberUpdatePreservesOmittedUnavailableAvatar(t *testing.T) {
	svc, repos, userID := newFamilyMemberTestService(t)
	svc.WithUploadService(NewUploadService(&config.StorageConfig{UploadPath: t.TempDir()}))
	member := &model.FamilyMember{
		UserID: userID, Name: "Original", Avatar: fmt.Sprintf("/uploads/%d/avatars/member/missing.png", userID), IsEnabled: true,
	}
	if err := repos.FamilyMember.Create(member); err != nil {
		t.Fatal(err)
	}

	updated, err := svc.Update(member.ID, userID, UpdateFamilyMemberRequest{Name: "Renamed"})
	if err != nil {
		t.Fatalf("ordinary edit should not resubmit the unavailable avatar: %v", err)
	}
	if updated.Avatar != member.Avatar {
		t.Fatalf("omitted avatar=%q, want preserved %q", updated.Avatar, member.Avatar)
	}
}

func TestFamilyMemberUpdateDefaultEnabledInvariant(t *testing.T) {
	for _, test := range []struct {
		name           string
		initialDefault bool
		initialEnabled bool
		isDefault      *bool
		isEnabled      *bool
		reject         bool
		wantDefault    bool
		wantEnabled    bool
	}{
		{name: "disable_default_clears_default", initialDefault: true, initialEnabled: true, isEnabled: boolPtr(false)},
		{name: "disable_and_clear_default", initialDefault: true, initialEnabled: true, isDefault: boolPtr(false), isEnabled: boolPtr(false)},
		{name: "reject_conflicting_current_default", initialDefault: true, initialEnabled: true, isDefault: boolPtr(true), isEnabled: boolPtr(false), reject: true},
		{name: "reject_conflicting_new_default", initialEnabled: true, isDefault: boolPtr(true), isEnabled: boolPtr(false), reject: true},
		{name: "reject_default_without_enabling_disabled_member", isDefault: boolPtr(true), reject: true},
		{name: "explicitly_enable_and_set_default", isDefault: boolPtr(true), isEnabled: boolPtr(true), wantDefault: true, wantEnabled: true},
		{name: "set_enabled_member_as_default", initialEnabled: true, isDefault: boolPtr(true), wantDefault: true, wantEnabled: true},
		{name: "ordinary_edit_keeps_default_enabled", initialDefault: true, initialEnabled: true, wantDefault: true, wantEnabled: true},
	} {
		t.Run(test.name, func(t *testing.T) {
			svc, repos, userID := newFamilyMemberTestService(t)
			peer := &model.FamilyMember{UserID: userID, Name: "Other", IsDefault: !test.initialDefault, IsEnabled: true}
			member := &model.FamilyMember{
				UserID: userID, Name: "Original", Avatar: "legacy-icon", Relationship: "self",
				Color: "#2563EB", SortOrder: 3, IsDefault: test.initialDefault, IsEnabled: true,
			}
			for _, row := range []*model.FamilyMember{peer, member} {
				if err := repos.FamilyMember.Create(row); err != nil {
					t.Fatal(err)
				}
			}
			member.IsEnabled = test.initialEnabled
			if err := repos.FamilyMember.Update(member); err != nil {
				t.Fatal(err)
			}
			before, err := repos.FamilyMember.GetByID(member.ID)
			if err != nil {
				t.Fatal(err)
			}
			peerBefore, err := repos.FamilyMember.GetByID(peer.ID)
			if err != nil {
				t.Fatal(err)
			}

			updated, updateErr := svc.Update(member.ID, userID, UpdateFamilyMemberRequest{
				Name: "Changed", Relationship: "child", Color: "#159b67",
				IsDefault: test.isDefault, IsEnabled: test.isEnabled,
			})
			stored, err := repos.FamilyMember.GetByID(member.ID)
			if err != nil {
				t.Fatal(err)
			}
			peerAfter, err := repos.FamilyMember.GetByID(peer.ID)
			if err != nil {
				t.Fatal(err)
			}
			if test.reject {
				if updateErr == nil {
					t.Error("default/disabled conflict was accepted")
				}
				if !reflect.DeepEqual(before, stored) || !reflect.DeepEqual(peerBefore, peerAfter) {
					t.Errorf("rejected update mutated members: before=%+v after=%+v peerBefore=%+v peerAfter=%+v", before, stored, peerBefore, peerAfter)
				}
				return
			}
			if updateErr != nil {
				t.Fatalf("valid update failed: %v", updateErr)
			}
			if updated.IsDefault != test.wantDefault || updated.IsEnabled != test.wantEnabled ||
				stored.IsDefault != test.wantDefault || stored.IsEnabled != test.wantEnabled {
				t.Errorf("state response=(default=%v enabled=%v) stored=(default=%v enabled=%v); want=(%v %v)",
					updated.IsDefault, updated.IsEnabled, stored.IsDefault, stored.IsEnabled, test.wantDefault, test.wantEnabled)
			}
			if test.wantDefault && peerAfter.IsDefault {
				t.Error("previous member remains default")
			}
		})
	}
}

func TestFamilyMemberUpdateDisablePreservesTransactionAttribution(t *testing.T) {
	svc, repos, userID := newFamilyMemberTestService(t)
	accountID := createAccountForTest(t, repos, userID, 100)
	member, err := svc.Create(userID, CreateFamilyMemberRequest{Name: "Original"})
	if err != nil {
		t.Fatal(err)
	}
	for _, tx := range []model.Transaction{
		{ID: "family-assigned", UserID: userID, AccountID: accountID, Type: "expense", Amount: 30, MemberID: &member.ID, TransactionDate: mustSummaryDate(t, "2026-11-01")},
		{ID: "family-unassigned", UserID: userID, AccountID: accountID, Type: "expense", Amount: 20, TransactionDate: mustSummaryDate(t, "2026-11-02")},
	} {
		createSummaryRawTransaction(t, repos, tx)
	}
	assignedBefore, err := repos.Transaction.GetByID("family-assigned")
	if err != nil {
		t.Fatal(err)
	}
	unassignedBefore, err := repos.Transaction.GetByID("family-unassigned")
	if err != nil {
		t.Fatal(err)
	}

	updated, err := svc.Update(member.ID, userID, UpdateFamilyMemberRequest{Name: member.Name, IsEnabled: boolPtr(false)})
	if err != nil {
		t.Fatal(err)
	}
	if updated.IsDefault || updated.IsEnabled {
		t.Error("disabling the default member must clear both flags")
	}
	assignedAfter, err := repos.Transaction.GetByID("family-assigned")
	if err != nil {
		t.Fatal(err)
	}
	unassignedAfter, err := repos.Transaction.GetByID("family-unassigned")
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(assignedBefore, assignedAfter) || !reflect.DeepEqual(unassignedBefore, unassignedAfter) {
		t.Error("member disable changed historical transactions")
	}
	summary, err := svc.Summary(userID, "2026-11")
	if err != nil {
		t.Fatal(err)
	}
	if summary.TotalExpense != 50 || len(summary.Members) != 1 ||
		summary.Members[0].MemberID != member.ID || summary.Members[0].ExpenseTotal != 30 || summary.Members[0].Count != 1 {
		t.Fatalf("historical summary changed: %+v", summary)
	}
}
