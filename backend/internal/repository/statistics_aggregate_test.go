package repository

import (
	"strings"
	"testing"
)

func TestStatisticsHistoricalBalanceSQLDialects(t *testing.T) {
	for _, test := range []struct {
		dialect string
		cast    string
	}{
		{dialect: "sqlite"},
		{dialect: "mysql", cast: "CAST(? AS DATETIME(6))"},
		{dialect: "mariadb", cast: "CAST(? AS DATETIME(6))"},
		{dialect: "postgres", cast: "CAST(? AS timestamptz)"},
	} {
		t.Run(test.dialect, func(t *testing.T) {
			sql := statisticsHistoricalBalanceSQL(test.dialect, 3)
			// Both owner predicates and all three timestamps must be bound.
			if strings.Count(sql, "?") != 5 {
				t.Fatalf("unexpected number of query parameters: %s", sql)
			}
			if test.cast == "" {
				if strings.Contains(sql, "CAST(") {
					t.Fatalf("expected unmodified SQLite time parameters: %s", sql)
				}
			} else if strings.Count(sql, test.cast) != 3 {
				t.Fatalf("expected one %s per boundary: %s", test.cast, sql)
			}
		})
	}
}
