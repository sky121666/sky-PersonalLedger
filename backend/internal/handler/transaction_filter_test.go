package handler

import (
	"encoding/json"
	"fmt"
	"net/url"
	"testing"
	"time"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/money"
)

func TestTransactionFilterContract(t *testing.T) {
	h, repos, user := newTransactionHandlerForTest(t)
	t.Cleanup(func() { closeTransactionHandlerDatabase(t, repos) })
	account := createTransactionHandlerAccount(t, repos, user)
	category := model.Category{ID: "category-food", UserID: user, Name: "食品", Type: "expense"}
	member := model.FamilyMember{ID: "member-owner", UserID: user, Name: "家人"}
	other := model.User{Username: "another", PasswordHash: "test"}
	for _, obj := range []any{&category, &member, &other} {
		if err := repos.Transaction.DB().Create(obj).Error; err != nil {
			t.Fatal(err)
		}
	}
	otherAccount := createTransactionHandlerAccount(t, repos, other.ID)
	paid := model.FamilyMember{UserID: user, Name: "付款人"}
	if err := repos.FamilyMember.Create(&paid); err != nil {
		t.Fatal(err)
	}
	at := time.Date(2026, 10, 31, 23, 59, 59, 0, time.Local)
	lending := "old-lending"
	rows := []model.Transaction{
		{ID: "ordinary-100", UserID: user, AccountID: account, CategoryID: &category.ID, MemberID: &member.ID, PaidByMemberID: &paid.ID, Type: "expense", Amount: 100, Tags: `["旅行","有\"引号","菜%_","青菜"]`, TransactionDate: at},
		{ID: "ordinary-20", UserID: user, AccountID: account, Type: "expense", Amount: 20, Tags: `["旅行家"]`, TransactionDate: at},
		{ID: "system-50", UserID: user, AccountID: account, Type: "expense", Amount: 50, Source: "system", TransactionDate: at},
		{ID: "lending-300", UserID: user, AccountID: account, Type: "expense", Amount: 300, LendingID: &lending, TransactionDate: at},
		{ID: "principal-400", UserID: user, AccountID: account, Type: "expense", Amount: 400, Source: "debt_principal", TransactionDate: at},
		{ID: "other", UserID: other.ID, AccountID: otherAccount, Type: "expense", Amount: 999, Tags: `["旅行"]`, TransactionDate: at},
		{ID: "deleted", UserID: user, AccountID: account, Type: "expense", Amount: 888, Tags: `["旅行"]`, TransactionDate: at},
		{ID: "next-month", UserID: user, AccountID: account, Type: "expense", Amount: 77, TransactionDate: at.Add(time.Second)},
	}
	for i := range rows {
		if err := repos.Transaction.Create(&rows[i]); err != nil {
			t.Fatal(err)
		}
	}
	if err := repos.Transaction.Delete("deleted"); err != nil {
		t.Fatal(err)
	}
	type result struct {
		Data struct {
			List    []model.Transaction
			Total   int64
			Summary *struct{ Income, Expense, Net money.Amount }
		}
	}
	get := func(q string) result {
		t.Helper()
		r := performTransactionListRequestTarget(h, user, "/transactions?"+q)
		if r.Code != 200 {
			t.Fatalf("%s => %d %s", q, r.Code, r.Body)
		}
		var v result
		if err := json.Unmarshal(r.Body.Bytes(), &v); err != nil {
			t.Fatal(err)
		}
		return v
	}
	base := "start_date=2026-10-01&end_date=2026-10-31"
	t.Run("statistics ignores principal lending system and deleted", func(t *testing.T) {
		r := get(base + "&scope=statistics&type=expense&with_summary=true&page_size=1")
		if r.Data.Total != 2 || len(r.Data.List) != 1 || r.Data.Summary == nil || r.Data.Summary.Expense != 120 || r.Data.Summary.Net != -120 {
			t.Fatalf("unexpected filtered summary: %+v", r.Data)
		}
	})
	t.Run("legacy ledger keeps lending and principal", func(t *testing.T) {
		r := get(base)
		if r.Data.Total != 4 || r.Data.Summary != nil {
			t.Fatalf("legacy: %+v", r.Data)
		}
	})
	for _, tc := range []struct{ name, q, id string }{
		{"member attribution", "member_id=" + member.ID, "ordinary-100"},
		{"payer is not attribution", "member_id=" + paid.ID, ""},
		{"unassigned category", "scope=statistics&type=expense&uncategorized=true", "ordinary-20"},
		{"unassigned member", "scope=statistics&type=expense&unassigned_member=true", "ordinary-20"},
		{"exact tag", "tag_name=" + url.QueryEscape("旅行"), "ordinary-100"},
		{"literal tag characters", "tag_name=" + url.QueryEscape("菜%_"), "ordinary-100"},
		{"quoted tag", "tag_name=" + url.QueryEscape("有\"引号"), "ordinary-100"},
		{"nonexistent reference", "category_id=missing", ""},
		{"foreign account", "account_id=" + otherAccount, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := get(base + "&" + tc.q)
			if tc.id == "" {
				if r.Data.Total != 0 {
					t.Fatalf("expanded filter: %+v", r.Data)
				}
			} else if r.Data.Total != 1 || len(r.Data.List) != 1 || r.Data.List[0].ID != tc.id {
				t.Fatalf("wrong match: %+v", r.Data)
			}
		})
	}
	t.Run("invalid and non array historical tags never match", func(t *testing.T) {
		for i, tags := range []string{`broken`, `"旅行"`, `{"旅行":"旅行"}`, `[["旅行"]]`, `null`, `["旅"`, `[1,true]`} {
			row := model.Transaction{ID: fmt.Sprintf("invalid-%d", i), UserID: user, AccountID: account, Type: "expense", Amount: 1, Tags: tags, TransactionDate: at}
			if err := repos.Transaction.Create(&row); err != nil {
				t.Fatal(err)
			}
		}
		r := get("tag_name=" + url.QueryEscape("旅行"))
		if r.Data.Total != 1 {
			t.Fatalf("malformed/scalar tag matched: %+v", r.Data)
		}
	})
	t.Run("summary covers all pages", func(t *testing.T) {
		for i := 0; i < 101; i++ {
			row := model.Transaction{ID: fmt.Sprintf("page-%d", i), UserID: user, AccountID: account, Type: "expense", Amount: 0.01, Tags: `["分页"]`, TransactionDate: at}
			if err := repos.Transaction.Create(&row); err != nil {
				t.Fatal(err)
			}
		}
		for _, page := range []int{1, 6} {
			r := get(fmt.Sprintf("scope=statistics&type=expense&with_summary=true&tag_name=%s&page=%d&page_size=20", url.QueryEscape("分页"), page))
			if r.Data.Total != 101 || r.Data.Summary == nil || r.Data.Summary.Expense != 1.01 {
				t.Fatalf("page summary: %+v", r.Data)
			}
		}
	})
}

func TestTransactionFilterRejectsAmbiguity(t *testing.T) {
	h, repos, user := newTransactionHandlerForTest(t)
	defer closeTransactionHandlerDatabase(t, repos)
	for _, q := range []string{"scope=unknown", "scope=statistics", "scope=statistics&type=transfer", "scope=statistics&type=expense&include_system=true", "with_summary=true", "member_id=a&unassigned_member=true", "category_id=b&uncategorized=true", "type=typo", "start_date=2026-10-31&end_date=2026-10-01", "min_amount=20&max_amount=10", "min_amount=-1", "member_id=a&member_id=b"} {
		t.Run(q, func(t *testing.T) {
			r := performTransactionListRequestTarget(h, user, "/transactions?"+q)
			if r.Code != 400 {
				t.Fatalf("want 400 got %d: %s", r.Code, r.Body)
			}
		})
	}
}
