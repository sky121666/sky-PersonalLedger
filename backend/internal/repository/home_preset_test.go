package repository

import (
	"errors"
	"path/filepath"
	"testing"
	"time"

	"github.com/sky/personal-ledger/internal/database"
	"github.com/sky/personal-ledger/internal/model"
	"gorm.io/gorm"
)

func TestUpdateHomePresetWritesOnlyThatColumn(t *testing.T) {
	db, err := database.Init(filepath.Join(t.TempDir(), "home-preset-repo.db"))
	if err != nil {
		t.Fatalf("init db: %v", err)
	}
	repo := NewUserRepository(db)

	lastLogin := time.Date(2026, 12, 1, 10, 30, 0, 0, time.UTC)
	user := &model.User{
		Username:     "alice",
		PasswordHash: "secret-hash",
		Nickname:     "Alice",
		Email:        "alice@example.test",
		Avatar:       "/uploads/1/avatars/profile/avatar.png",
		Bio:          "bio",
		LastLoginAt:  &lastLogin,
	}
	if err := repo.Create(user); err != nil {
		t.Fatalf("create user: %v", err)
	}

	if err := repo.UpdateHomePreset(user.ID, model.HomePresetBudget); err != nil {
		t.Fatalf("update home preset: %v", err)
	}

	stored, err := repo.GetByID(user.ID)
	if err != nil {
		t.Fatalf("get user: %v", err)
	}
	if stored.HomePreset != model.HomePresetBudget {
		t.Fatalf("home_preset = %q, want %q", stored.HomePreset, model.HomePresetBudget)
	}
	if stored.PasswordHash != user.PasswordHash || stored.Nickname != user.Nickname ||
		stored.Email != user.Email || stored.Avatar != user.Avatar || stored.Bio != user.Bio {
		t.Fatalf("unrelated profile fields changed: %#v", stored)
	}
	if stored.LastLoginAt == nil || !stored.LastLoginAt.Equal(lastLogin) {
		t.Fatalf("login state changed: %v", stored.LastLoginAt)
	}
}

func TestUpdateHomePresetIsIdempotentAndFailsForMissingUser(t *testing.T) {
	db, err := database.Init(filepath.Join(t.TempDir(), "home-preset-repo.db"))
	if err != nil {
		t.Fatalf("init db: %v", err)
	}
	repo := NewUserRepository(db)

	user := &model.User{Username: "alice", PasswordHash: "secret-hash"}
	if err := repo.Create(user); err != nil {
		t.Fatalf("create user: %v", err)
	}

	for i := 0; i < 2; i++ {
		if err := repo.UpdateHomePreset(user.ID, model.HomePresetTransactions); err != nil {
			t.Fatalf("repeated save %d: %v", i, err)
		}
	}
	stored, err := repo.GetByID(user.ID)
	if err != nil || stored.HomePreset != model.HomePresetTransactions {
		t.Fatalf("stored after repeat: user=%v err=%v", stored, err)
	}

	if err := db.Delete(&model.User{}, "id = ?", user.ID).Error; err != nil {
		t.Fatalf("soft delete user: %v", err)
	}
	if err := repo.UpdateHomePreset(user.ID, model.HomePresetOverview); !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatalf("soft-deleted user update = %v, want record not found", err)
	}
}
