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

func TestInventoryMigrationFromV17(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "v17.db")), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&schemaMigration{}); err != nil {
		t.Fatal(err)
	}
	if err := recordSchemaMigration(db, versionedMigration{Version: 17, Name: "user_home_preset"}); err != nil {
		t.Fatal(err)
	}
	for _, sql := range []string{
		"CREATE TABLE inventory_items (id TEXT PRIMARY KEY, version INTEGER)",
		"INSERT INTO inventory_items VALUES ('milk', 5)",
		"CREATE TABLE notification_settings (id INTEGER PRIMARY KEY, enabled BOOLEAN)",
		"INSERT INTO notification_settings VALUES (1, false)",
	} {
		if err := db.Exec(sql).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := applySchemaMigrations(db); err != nil {
		t.Fatal(err)
	}
	if v, err := latestSchemaVersion(db); err != nil || v != 19 {
		t.Fatalf("schema=%d err=%v", v, err)
	}
	var count int
	if err := db.Raw("SELECT count(*) FROM inventory_items i CROSS JOIN notification_settings n WHERE i.id='milk' AND i.version=5 AND i.need_restock=false AND n.id=1 AND n.enabled=false AND n.notify_inventory_expiry=true").Scan(&count).Error; err != nil || count != 1 {
		t.Fatalf("preserved rows with defaults=%d err=%v", count, err)
	}
}

func TestInventoryMigrationFromV18(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "v18.db")), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	conn, _ := db.DB()
	defer conn.Close()
	if err := db.AutoMigrate(&schemaMigration{}); err != nil {
		t.Fatal(err)
	}
	if err := recordSchemaMigration(db, versionedMigration{Version: 18, Name: "inventory_restock_and_expiry_notifications"}); err != nil {
		t.Fatal(err)
	}
	for _, query := range []string{
		"CREATE TABLE inventory_items (id TEXT PRIMARY KEY, name TEXT, need_restock BOOLEAN)",
		"CREATE TABLE inventory_batches (id TEXT PRIMARY KEY, item_id TEXT, status TEXT, version INTEGER)",
		"INSERT INTO inventory_items VALUES ('i','milk',true)",
		"INSERT INTO inventory_batches VALUES ('b','i','low',7)",
	} {
		if err := db.Exec(query).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := applySchemaMigrations(db); err != nil {
		t.Fatal(err)
	}
	var count int
	if err := db.Raw(`SELECT count(*) FROM inventory_items i JOIN inventory_batches b ON i.id=b.item_id
 WHERE i.id='i' AND i.name='milk' AND i.need_restock AND b.id='b' AND b.status='low' AND b.version=7
 AND i.barcode IS NULL AND b.quantity IS NULL AND b.unit IS NULL AND b.opened_on IS NULL`).Scan(&count).Error; err != nil || count != 1 {
		t.Fatalf("rows=%d err=%v", count, err)
	}
	if !db.Migrator().HasIndex(&model.InventoryItem{}, "Barcode") {
		t.Fatal("missing barcode index")
	}
}
