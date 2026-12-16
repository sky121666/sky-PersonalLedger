package database

import (
	"path/filepath"
	"reflect"
	"testing"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func TestFinancialReportingMigrationAddsEmptyFactsWithoutRewritingHistory(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "schema15.db")), &gorm.Config{
		Logger: logger.Default.LogMode(logger.Silent),
	})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	defer sqlDB.Close()
	for _, statement := range []string{
		`CREATE TABLE accounts (id TEXT PRIMARY KEY, user_id INTEGER, current_balance_cents BIGINT)`,
		`CREATE TABLE budgets (id TEXT PRIMARY KEY, user_id INTEGER, amount_cents BIGINT, deleted_at DATETIME)`,
		`CREATE TABLE lendings (id TEXT PRIMARY KEY, user_id INTEGER, current_balance_cents BIGINT, deleted_at DATETIME)`,
		`CREATE TABLE reminders (id TEXT PRIMARY KEY, user_id INTEGER, current_balance_cents BIGINT)`,
		`INSERT INTO accounts VALUES ('cash',7,70000),('credit',7,40000)`,
		`INSERT INTO budgets VALUES ('old',7,900000,NULL),('deleted',7,12300,'2026-10-31')`,
		`INSERT INTO lendings VALUES ('receivable',7,30000,NULL),('deleted-open',7,10000,'2026-10-31')`,
		`INSERT INTO reminders VALUES ('legacy',7,90000)`,
		`CREATE INDEX preserved_budget_owner ON budgets(user_id)`,
		`CREATE TRIGGER no_budget_backfill BEFORE UPDATE ON budgets BEGIN SELECT RAISE(FAIL, 'history changed'); END`,
	} {
		if err := db.Exec(statement).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := db.AutoMigrate(&schemaMigration{}); err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&schemaMigration{Version: 15, Name: "existing_schema15"}).Error; err != nil {
		t.Fatal(err)
	}
	snapshot := func() map[string][]map[string]any {
		t.Helper()
		result := map[string][]map[string]any{}
		for _, table := range []string{"accounts", "budgets", "lendings", "reminders"} {
			var rows []map[string]any
			if err := db.Table(table).Order("id").Find(&rows).Error; err != nil {
				t.Fatal(err)
			}
			result[table] = rows
		}
		var objects []map[string]any
		if err := db.Raw(`SELECT name,sql FROM sqlite_master WHERE name IN
			('accounts','budgets','lendings','reminders','preserved_budget_owner','no_budget_backfill') ORDER BY name`).Scan(&objects).Error; err != nil {
			t.Fatal(err)
		}
		result["schema"] = objects
		return result
	}
	before := snapshot()
	if err := applySchemaMigrations(db); err != nil {
		t.Fatal(err)
	}
	for _, table := range []string{"budget_revisions", "net_worth_decisions"} {
		if !db.Migrator().HasTable(table) {
			t.Fatalf("missing new fact table %s", table)
		}
		var count int64
		if err := db.Table(table).Count(&count).Error; err != nil || count != 0 {
			t.Fatalf("%s was backfilled: count=%d err=%v", table, count, err)
		}
	}
	if !reflect.DeepEqual(before, snapshot()) {
		t.Fatal("financial reporting migration changed legacy rows, columns, indexes or triggers")
	}
	if version, err := latestSchemaVersion(db); err != nil || version != currentSchemaVersion {
		t.Fatalf("schema version = %d err=%v, want %d", version, err, currentSchemaVersion)
	}
	if err := applySchemaMigrations(db); err != nil {
		t.Fatalf("migration not idempotent: %v", err)
	}
	if !reflect.DeepEqual(before, snapshot()) {
		t.Fatal("repeated migration changed history")
	}
}
