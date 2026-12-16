package database

import (
	"path/filepath"
	"testing"
	"time"

	"github.com/sky/personal-ledger/internal/config"
	"github.com/sky/personal-ledger/internal/model"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

// legacyUserV16 intentionally models the users table before the home preset
// column existed. Keeping the fixture narrow proves migration 17 upgrades old
// rows instead of only building fresh databases.
type legacyUserV16 struct {
	ID           uint   `gorm:"primaryKey"`
	Username     string `gorm:"size:50;uniqueIndex;not null"`
	PasswordHash string `gorm:"size:255;not null"`
	Nickname     string `gorm:"size:50"`
	Email        string `gorm:"size:100"`
	Avatar       string `gorm:"size:255"`
	Bio          string `gorm:"size:200"`
	CreatedAt    time.Time
	UpdatedAt    time.Time
	DeletedAt    gorm.DeletedAt `gorm:"index"`
}

func (legacyUserV16) TableName() string { return "users" }

func TestHomePresetMigrationUpgradesV16PreservingData(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "home-preset-v16.db")
	legacyDB, err := gorm.Open(sqlite.Open(dbPath), &gorm.Config{})
	if err != nil {
		t.Fatalf("open v16 sqlite: %v", err)
	}
	if err := legacyDB.AutoMigrate(&schemaMigration{}, &legacyUserV16{}); err != nil {
		t.Fatalf("create v16 schema: %v", err)
	}
	if err := legacyDB.Create(&schemaMigration{
		Version:   16,
		Name:      "budget_revisions_and_net_worth_decisions",
		AppliedAt: time.Now().UTC(),
	}).Error; err != nil {
		t.Fatalf("record v16 schema: %v", err)
	}
	legacy := legacyUserV16{
		Username:     "alice",
		PasswordHash: "secret-hash",
		Nickname:     "Alice",
		Email:        "alice@example.test",
		Bio:          "legacy-bio",
	}
	if err := legacyDB.Create(&legacy).Error; err != nil {
		t.Fatalf("seed v16 user: %v", err)
	}
	if err := legacyDB.Exec("CREATE TRIGGER keep_user_trigger AFTER UPDATE OF bio ON users BEGIN SELECT 1; END").Error; err != nil {
		t.Fatal(err)
	}
	sqlDB, err := legacyDB.DB()
	if err != nil {
		t.Fatalf("get v16 sql db: %v", err)
	}
	if err := sqlDB.Close(); err != nil {
		t.Fatalf("close v16 sqlite: %v", err)
	}

	db, err := InitWithConfig(config.DatabaseConfig{Driver: "sqlite", Path: dbPath})
	if err != nil {
		t.Fatalf("upgrade v16 sqlite: %v", err)
	}
	if !db.Migrator().HasColumn(&model.User{}, "HomePreset") {
		t.Fatal("migration 17 did not add the home_preset column")
	}
	if !db.Migrator().HasConstraint(&model.User{}, "chk_users_home_preset") {
		t.Fatal("migration 17 did not add the home preset value constraint")
	}

	var objects int
	if err := db.Raw("SELECT COUNT(*) FROM sqlite_master WHERE tbl_name = 'users' AND name IN ('idx_users_username','idx_users_deleted_at','keep_user_trigger')").Scan(&objects).Error; err != nil || objects != 3 {
		t.Fatalf("migration must retain both user indexes and trigger, got %d (err=%v)", objects, err)
	}
	var upgraded model.User
	if err := db.First(&upgraded, "id = ?", legacy.ID).Error; err != nil {
		t.Fatalf("load upgraded user: %v", err)
	}
	if upgraded.HomePreset != model.HomePresetOverview {
		t.Fatalf("upgraded home_preset = %q, want %q", upgraded.HomePreset, model.HomePresetOverview)
	}
	if upgraded.Username != legacy.Username || upgraded.PasswordHash != legacy.PasswordHash ||
		upgraded.Nickname != legacy.Nickname || upgraded.Email != legacy.Email || upgraded.Bio != legacy.Bio {
		t.Fatalf("v16 user data changed during migration: %#v", upgraded)
	}
	version, err := latestSchemaVersion(db)
	if err != nil || version != currentSchemaVersion {
		t.Fatalf("upgraded schema version = %d, want %d (err=%v)", version, currentSchemaVersion, err)
	}
}

func TestHomePresetColumnAndConstraintOnFreshDatabase(t *testing.T) {
	db, err := Init(filepath.Join(t.TempDir(), "home-preset-fresh.db"))
	if err != nil {
		t.Fatalf("init fresh db: %v", err)
	}
	if !db.Migrator().HasColumn(&model.User{}, "HomePreset") {
		t.Fatal("fresh database is missing the home_preset column")
	}
	if !db.Migrator().HasConstraint(&model.User{}, "chk_users_home_preset") {
		t.Fatal("fresh database is missing the home preset value constraint")
	}

	user := &model.User{Username: "fresh", PasswordHash: "hash"}
	if err := db.Create(user).Error; err != nil {
		t.Fatalf("create user: %v", err)
	}
	var stored model.User
	if err := db.First(&stored, "id = ?", user.ID).Error; err != nil {
		t.Fatalf("load user: %v", err)
	}
	if stored.HomePreset != model.HomePresetOverview {
		t.Fatalf("fresh user home_preset = %q, want %q", stored.HomePreset, model.HomePresetOverview)
	}

	// The dedicated column is constrained at the storage layer as well.
	if err := db.Exec("INSERT INTO users (username, password_hash, home_preset) VALUES (?, ?, ?)",
		"bad-user", "hash", "summary").Error; err == nil {
		t.Fatal("storage accepted an invalid home preset; expected constraint violation")
	}
}
