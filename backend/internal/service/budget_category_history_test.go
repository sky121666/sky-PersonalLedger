package service

import (
	"reflect"
	"testing"
)

func TestBudgetRetainsRetiredCategoryNamesAndTotals(t *testing.T) {
	budgets, family, transactions, repos, userID := newBudgetTestService(t)
	accountID := createAccountForTest(t, repos, userID, 10000)
	categoryID := createBudgetCategoryForTest(t, repos, userID, "旧餐饮")
	member, err := family.Create(userID, CreateFamilyMemberRequest{Name: "家人"})
	if err != nil {
		t.Fatal(err)
	}
	for _, memberID := range []*string{nil, &member.ID} {
		if _, err := budgets.SetCategoryBudget(userID, SetBudgetRequest{CategoryID: &categoryID, MemberID: memberID, Amount: 50000, AlertThreshold: 75}); err != nil {
			t.Fatal(err)
		}
	}
	createBudgetTransaction(t, transactions, userID, accountID, categoryID, member.ID, 3995, "2026-05-12")
	before, err := budgets.List(userID, "2026-05")
	if err != nil {
		t.Fatal(err)
	}
	if err := NewCategoryService(repos.Category).Delete(categoryID, userID); err != nil {
		t.Fatal(err)
	}
	after, err := budgets.List(userID, "2026-05")
	if err != nil {
		t.Fatal(err)
	}
	for _, item := range []BudgetItem{
		findBudgetItemByScope(t, after.CategoryBudgets, &categoryID, nil),
		findBudgetItemByScope(t, after.MemberBudgets, &categoryID, &member.ID),
	} {
		if item.CategoryName != "旧餐饮" || item.Amount != 50000 || item.Spent != 3995 || item.Remaining != 46005 || item.AlertThreshold != 75 {
			t.Errorf("retirement changed historical budget: %+v", item)
		}
	}
	if !reflect.DeepEqual(before, after) {
		t.Fatalf("budget response changed after retirement: before=%+v after=%+v", before, after)
	}
	choices, err := repos.Category.GetByUserID(userID, "expense")
	if err != nil || len(choices) != 0 {
		t.Fatalf("historical preload made category selectable: %+v, %v", choices, err)
	}
}
