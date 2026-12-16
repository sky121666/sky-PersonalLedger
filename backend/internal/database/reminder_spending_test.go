package database

import (
	"path/filepath"
	"reflect"
	"testing"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func TestReminderSpendingMigration15PreservesLegacyRowsAndIsIdempotent(t *testing.T) {
	var migration *versionedMigration
	for i := range schemaMigrations {
		if schemaMigrations[i].Version == 15 {
			migration = &schemaMigrations[i]
		}
	}
	if migration == nil {
		t.Fatal("payment spending migration 15 is missing")
	}
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "legacy-v14.db")), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	defer sqlDB.Close()
	for _, statement := range []string{
		`CREATE TABLE transactions (
			id TEXT PRIMARY KEY, user_id INTEGER, account_id TEXT, amount_cents BIGINT,
			principal_amount_cents BIGINT, interest_amount_cents BIGINT,
			amount REAL, transaction_date DATETIME, created_at DATETIME, updated_at DATETIME,
			deleted_at DATETIME, source TEXT, reminder_id TEXT, member_id TEXT, category_id TEXT)`,
		`CREATE TABLE reminders (
			id TEXT PRIMARY KEY, user_id INTEGER, account_id TEXT,
			current_balance_cents BIGINT, total_paid_cents BIGINT, interest_paid_cents BIGINT,
			created_at DATETIME, updated_at DATETIME, deleted_at DATETIME)`,
		`CREATE TABLE accounts (id TEXT PRIMARY KEY, current_balance_cents BIGINT, current_balance REAL)`,
		`CREATE INDEX legacy_transaction_date ON transactions(transaction_date)`,
		`CREATE TRIGGER no_history_rewrite BEFORE UPDATE ON transactions BEGIN SELECT RAISE(FAIL, 'legacy payment was rewritten'); END`,
		`INSERT INTO accounts VALUES ('cash', 898000, 7.77)`,
		`INSERT INTO transactions VALUES
			('legacy-payment', 7, 'cash', 102000, 100000, 2000, 9.99,
			'2026-10-31 23:59:59', '2026-10-31 23:59:59', '2026-11-01 00:00:00', NULL, 'reminder', 'r', 'member', 'category'),
			('legacy-tombstone', 8, 'cash', 1, 1, 0, 5.55,
			'2026-09-30 00:00:00', '2026-09-30 00:00:00', '2026-10-01 00:00:00', '2026-10-02 00:00:00', 'reminder', 'r', NULL, NULL)`,
		`INSERT INTO reminders VALUES
			('r', 7, 'debt', 400000, 102000, 2000, '2026-10-01 00:00:00', '2026-11-01 00:00:00', NULL),
			('deleted-r', 8, NULL, NULL, 0, 0, '2026-09-01 00:00:00', '2026-09-01 00:00:00', '2026-09-02 00:00:00')`,
	} {
		if err := db.Exec(statement).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := db.AutoMigrate(&schemaMigration{}); err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&schemaMigration{Version: 14, Name: "existing_v14"}).Error; err != nil {
		t.Fatal(err)
	}
	readRows := func(query string) []map[string]any {
		t.Helper()
		var rows []map[string]any
		if err := db.Raw(query).Scan(&rows).Error; err != nil {
			t.Fatal(err)
		}
		return rows
	}
	legacyQueries := []string{
		`SELECT id,user_id,account_id,amount_cents,principal_amount_cents,interest_amount_cents,amount,
			transaction_date,created_at,updated_at,deleted_at,source,reminder_id,member_id,category_id FROM transactions ORDER BY id`,
		`SELECT id,user_id,account_id,current_balance_cents,total_paid_cents,interest_paid_cents,
			created_at,updated_at,deleted_at FROM reminders ORDER BY id`,
		`SELECT * FROM accounts`,
		`SELECT name,sql FROM sqlite_master WHERE type IN ('index','trigger') AND name NOT LIKE 'sqlite_autoindex%'
			AND tbl_name IN ('transactions','reminders','accounts','schema_migrations') ORDER BY name`,
	}
	before := make([][]map[string]any, len(legacyQueries))
	for i, query := range legacyQueries {
		before[i] = readRows(query)
	}
	if err := applySchemaMigrations(db); err != nil {
		t.Fatal(err)
	}
	for _, column := range []struct{ table, name string }{
		{"transactions", "spending_policy_version"},
		{"transactions", "spending_amount_cents"},
		{"transactions", "principal_spending_mode"},
		{"transactions", "interest_spending_mode"},
		{"reminders", "principal_spending_mode"},
	} {
		if !db.Migrator().HasColumn(column.table, column.name) {
			t.Fatalf("missing %s.%s", column.table, column.name)
		}
	}
	var untouched int64
	if err := db.Raw(`SELECT COUNT(*) FROM transactions WHERE spending_policy_version = 0 AND spending_amount_cents IS NULL
		AND COALESCE(principal_spending_mode, '') = '' AND COALESCE(interest_spending_mode, '') = ''`).Scan(&untouched).Error; err != nil || untouched != 2 {
		t.Fatalf("legacy transactions got spending semantics: %d err=%v", untouched, err)
	}
	if err := db.Raw(`SELECT COUNT(*) FROM reminders WHERE COALESCE(principal_spending_mode, '') = ''`).Scan(&untouched).Error; err != nil || untouched != 2 {
		t.Fatalf("legacy reminder defaults guessed: %d err=%v", untouched, err)
	}
	if err := migration.Apply(db); err != nil {
		t.Fatalf("column migration is not safe to reapply: %v", err)
	}
	if err := applySchemaMigrations(db); err != nil {
		t.Fatalf("recorded migration reapplied: %v", err)
	}
	for i, query := range legacyQueries {
		if after := readRows(query); !reflect.DeepEqual(before[i], after) {
			t.Fatalf("migration rewrote legacy values or schema objects for query %d:\nbefore=%#v\nafter=%#v", i, before[i], after)
		}
	}
	if version, err := latestSchemaVersion(db); err != nil || version != currentSchemaVersion {
		t.Fatalf("schema version = %d err=%v, want %d", version, err, currentSchemaVersion)
	}
}
