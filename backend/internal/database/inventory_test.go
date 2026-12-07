package database

import (
	"path/filepath"
	"testing"

	"github.com/sky/personal-ledger/internal/model"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestInventoryMigrationPreservesFinancialFacts(t *testing.T) {
	path := filepath.Join(t.TempDir(), "upgrade.db")
	db, e := gorm.Open(sqlite.Open(path), &gorm.Config{})
	if e != nil {
		t.Fatal(e)
	}
	if e := db.AutoMigrate(&schemaMigration{}); e != nil {
		t.Fatal(e)
	}
	for _, m := range schemaMigrations {
		if m.Version >= 14 {
			continue
		}
		if e := m.Apply(db); e != nil {
			t.Fatal(e)
		}
		if e := recordSchemaMigration(db, m); e != nil {
			t.Fatal(e)
		}
	}
	account := model.Account{ID: "financial-before-inventory", UserID: 1, Name: "cash", Type: "cash", CurrentBalance: 123.45, InitialBalance: 123.45}
	if e := db.Create(&account).Error; e != nil {
		t.Fatal(e)
	}
	old, _ := db.DB()
	_ = old.Close()
	upgraded, e := Init(path)
	if e != nil {
		t.Fatal(e)
	}
	sql, _ := upgraded.DB()
	defer sql.Close()
	for _, table := range []any{&model.InventoryCategory{}, &model.InventoryItem{}, &model.InventoryBatch{}, &model.InventoryRequest{}, &model.InventoryState{}} {
		if !upgraded.Migrator().HasTable(table) {
			t.Fatalf("missing inventory table %T", table)
		}
	}
	var current model.Account
	if e := upgraded.First(&current, "id = ?", account.ID).Error; e != nil || current.CurrentBalance != 123.45 || current.InitialBalance != 123.45 || current.DebtTrackingMode != "legacy" {
		t.Fatalf("financial facts changed: %#v %v", current, e)
	}
	var count int64
	if e := upgraded.Model(&model.InventoryCategory{}).Count(&count).Error; e != nil || count != 0 {
		t.Fatalf("migration implicitly seeded categories: %d %v", count, e)
	}
}
