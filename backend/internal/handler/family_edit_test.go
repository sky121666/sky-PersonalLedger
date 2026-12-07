package handler

import (
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/sky/personal-ledger/internal/config"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/service"
)

func TestFamilyMemberHandlerUpdateAvatarPresence(t *testing.T) {
	for _, test := range []struct {
		name    string
		payload map[string]any
		clear   bool
	}{
		{name: "omitted", payload: map[string]any{"name": "Renamed"}},
		{name: "null", payload: map[string]any{"name": "Renamed", "avatar": nil}},
		{name: "empty", payload: map[string]any{"name": "Renamed", "avatar": ""}, clear: true},
	} {
		t.Run(test.name, func(t *testing.T) {
			_, userID, repos := newFamilyMemberTestHandlerWithRepos(t)
			uploadRoot := t.TempDir()
			avatar := fmt.Sprintf("/uploads/%d/avatars/member/original.png", userID)
			path := filepath.Join(uploadRoot, fmt.Sprint(userID), "avatars", "member", "original.png")
			if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(path, []byte("synthetic avatar"), 0600); err != nil {
				t.Fatal(err)
			}
			svc := service.NewFamilyMemberService(repos.FamilyMember).
				WithUploadService(service.NewUploadService(&config.StorageConfig{UploadPath: uploadRoot}))
			member, err := svc.Create(userID, service.CreateFamilyMemberRequest{Name: "Original", Avatar: avatar})
			if err != nil {
				t.Fatal(err)
			}

			result := performFamilyMemberRequest(NewFamilyHandler(svc), userID, http.MethodPut, "/family/members/"+member.ID, test.payload)
			if result.Code != http.StatusOK {
				t.Fatalf("status=%d body=%s", result.Code, result.Body.String())
			}
			stored, err := repos.FamilyMember.GetByID(member.ID)
			if err != nil {
				t.Fatal(err)
			}
			want := avatar
			if test.clear {
				want = ""
			}
			response := decodeFamilyMemberResponse(t, result.Body.Bytes())
			if response["avatar"] != want || stored.Avatar != want || stored.Name != "Renamed" {
				t.Errorf("response=%v stored=%+v; want avatar=%q name=Renamed", response, stored, want)
			}
			content, err := os.ReadFile(path)
			if err != nil || string(content) != "synthetic avatar" {
				t.Errorf("avatar file changed: content=%q err=%v", content, err)
			}
		})
	}
}

func TestFamilyMemberHandlerRejectsDefaultDisabledConflict(t *testing.T) {
	h, userID, repos := newFamilyMemberTestHandlerWithRepos(t)
	peer := &model.FamilyMember{UserID: userID, Name: "Current default", IsDefault: true, IsEnabled: true}
	member := &model.FamilyMember{UserID: userID, Name: "Original", Avatar: "legacy-icon", IsEnabled: true}
	for _, row := range []*model.FamilyMember{peer, member} {
		if err := repos.FamilyMember.Create(row); err != nil {
			t.Fatal(err)
		}
	}
	before, err := repos.FamilyMember.GetByID(member.ID)
	if err != nil {
		t.Fatal(err)
	}
	peerBefore, err := repos.FamilyMember.GetByID(peer.ID)
	if err != nil {
		t.Fatal(err)
	}

	result := performFamilyMemberRequest(h, userID, http.MethodPut, "/family/members/"+member.ID, map[string]any{
		"name": "Changed", "avatar": "", "is_default": true, "is_enabled": false,
	})
	if result.Code != http.StatusBadRequest || !strings.Contains(result.Body.String(), "默认成员必须启用") {
		t.Errorf("conflict response status=%d body=%s, want explanatory 400", result.Code, result.Body.String())
	}
	after, err := repos.FamilyMember.GetByID(member.ID)
	if err != nil {
		t.Fatal(err)
	}
	peerAfter, err := repos.FamilyMember.GetByID(peer.ID)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(before, after) || !reflect.DeepEqual(peerBefore, peerAfter) {
		t.Error("rejected conflict changed member fields or the existing default")
	}
}

func TestFamilyMemberHandlerDisableCurrentDefault(t *testing.T) {
	h, userID, repos := newFamilyMemberTestHandlerWithRepos(t)
	member := &model.FamilyMember{UserID: userID, Name: "Original", IsDefault: true, IsEnabled: true}
	if err := repos.FamilyMember.Create(member); err != nil {
		t.Fatal(err)
	}

	result := performFamilyMemberRequest(h, userID, http.MethodPut, "/family/members/"+member.ID, map[string]any{
		"name": "Original", "is_enabled": false,
	})
	if result.Code != http.StatusOK {
		t.Fatalf("disable status=%d body=%s", result.Code, result.Body.String())
	}
	updated := decodeFamilyMemberResponse(t, result.Body.Bytes())
	stored, err := repos.FamilyMember.GetByID(member.ID)
	if err != nil {
		t.Fatal(err)
	}
	if updated["is_default"] != false || updated["is_enabled"] != false || stored.IsDefault || stored.IsEnabled {
		t.Fatalf("disabled default response=%v stored=%+v; want both flags false", updated, stored)
	}
}
