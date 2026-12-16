package service

import (
	"fmt"
	"strings"
	"testing"

	"github.com/sky/personal-ledger/internal/repository"
	"gorm.io/gorm"
)

// The injected trigger aborts only the save that would make B the default,
// after the previous default has been cleared. Without one enclosing
// transaction that clear would be committed and the original default lost.
func TestFamilyMemberSwitchDefaultRollsBackOnPartialWriteFailure(t *testing.T) {
	svc, repos, userID := newFamilyMemberTestService(t)
	a, err := svc.Create(userID, CreateFamilyMemberRequest{Name: "A", Relationship: "self"})
	if err != nil {
		t.Fatal(err)
	}
	b, err := svc.Create(userID, CreateFamilyMemberRequest{Name: "B", Relationship: "spouse"})
	if err != nil {
		t.Fatal(err)
	}
	if !a.IsDefault || b.IsDefault {
		t.Fatalf("fixture defaults A=%t B=%t", a.IsDefault, b.IsDefault)
	}

	db := repos.Transaction.DB()
	if err := db.Exec(`CREATE TRIGGER fail_switch BEFORE UPDATE OF is_default ON family_members
		WHEN NEW.name='B' AND NEW.is_default=1
		BEGIN SELECT RAISE(ABORT,'family member default switch failed'); END`).Error; err != nil {
		t.Fatal(err)
	}

	_, err = svc.Update(b.ID, userID, UpdateFamilyMemberRequest{
		Name: "B", Relationship: "changed", IsDefault: boolPtr(true),
	})
	if err == nil || !strings.Contains(err.Error(), "family member default switch failed") {
		t.Fatalf("injected write failure = %v", err)
	}

	// An enclosing transaction can handle the error and still commit other work.
	if err := repository.FinanceWriteTransaction(db, func(tx *gorm.DB) error {
		enclosed := NewFamilyMemberService(repository.NewFamilyMemberRepository(tx))
		_, err := enclosed.Update(b.ID, userID, UpdateFamilyMemberRequest{Name: "B", IsDefault: boolPtr(true)})
		if err == nil || !strings.Contains(err.Error(), "family member default switch failed") {
			t.Fatalf("expected the nested switch to fail, got %v", err)
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}

	afterA, err := svc.GetByID(a.ID, userID)
	if err != nil {
		t.Fatal(err)
	}
	afterB, err := svc.GetByID(b.ID, userID)
	if err != nil {
		t.Fatal(err)
	}
	if !afterA.IsDefault || afterB.IsDefault {
		t.Fatalf("rollback incomplete: A=%t B=%t", afterA.IsDefault, afterB.IsDefault)
	}
	if afterB.Name != "B" || afterB.Relationship != "spouse" {
		t.Fatalf("partial write leaked: %+v", afterB)
	}
}

// A service bound to a caller's transaction must join it, not open a second
// SQLite writer or take the single-writer lock twice.
func TestFamilyMemberEnclosedWriteJoinsCallerTransaction(t *testing.T) {
	svc, repos, userID := newFamilyMemberTestService(t)
	a, err := svc.Create(userID, CreateFamilyMemberRequest{Name: "A"})
	if err != nil {
		t.Fatal(err)
	}
	b, err := svc.Create(userID, CreateFamilyMemberRequest{Name: "B"})
	if err != nil {
		t.Fatal(err)
	}
	db := repos.Transaction.DB()
	if err := repository.FinanceWriteTransaction(db, func(tx *gorm.DB) error {
		if _, err := repository.NewUserRepository(tx).GetByIDForUpdate(userID); err != nil {
			return err
		}
		enclosed := NewFamilyMemberService(repository.NewFamilyMemberRepository(tx))
		_, err := enclosed.Update(b.ID, userID, UpdateFamilyMemberRequest{Name: "B", IsDefault: boolPtr(true)})
		return err
	}); err != nil {
		t.Fatalf("enclosed default switch: %v", err)
	}
	afterA, err := svc.GetByID(a.ID, userID)
	if err != nil {
		t.Fatal(err)
	}
	afterB, err := svc.GetByID(b.ID, userID)
	if err != nil {
		t.Fatal(err)
	}
	if afterA.IsDefault || !afterB.IsDefault {
		t.Fatalf("enclosed switch A=%t B=%t, want A=false B=true", afterA.IsDefault, afterB.IsDefault)
	}
}

func runMemberWrites(t *testing.T, count int, write func(int) error) {
	t.Helper()
	start := make(chan struct{})
	results := make(chan error, count)
	for i := range count {
		go func() {
			<-start
			results <- write(i)
		}()
	}
	close(start)
	for range count {
		if err := <-results; err != nil {
			t.Errorf("concurrent member write: %v", err)
		}
	}
}

func TestFamilyMemberConcurrentCreateAndSwitch(t *testing.T) {
	svc, _, userID := newFamilyMemberTestService(t)
	const count = 6
	runMemberWrites(t, count, func(i int) error {
		_, err := svc.Create(userID, CreateFamilyMemberRequest{Name: fmt.Sprintf("member-%d", i)})
		return err
	})
	members, err := svc.List(userID)
	if err != nil || len(members) != count {
		t.Fatalf("created %d members, want %d, err=%v", len(members), count, err)
	}
	assertSingleFamilyDefault(t, svc, userID)
	runMemberWrites(t, count, func(i int) error {
		_, err := svc.Update(members[i].ID, userID, UpdateFamilyMemberRequest{Name: members[i].Name, IsDefault: boolPtr(true)})
		return err
	})
	assertSingleFamilyDefault(t, svc, userID)
}

func TestFamilyMemberConcurrentEditDisableDeleteWithDefaultSwitch(t *testing.T) {
	svc, _, userID := newFamilyMemberTestService(t)
	var ids []string
	for _, name := range []string{"A", "B", "C"} {
		member, err := svc.Create(userID, CreateFamilyMemberRequest{Name: name})
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, member.ID)
	}
	runMemberWrites(t, 4, func(i int) error {
		switch i {
		case 0:
			_, err := svc.Update(ids[1], userID, UpdateFamilyMemberRequest{Name: "B", IsDefault: boolPtr(true)})
			return err
		case 1:
			_, err := svc.Update(ids[0], userID, UpdateFamilyMemberRequest{Name: "A-renamed"})
			return err
		case 2:
			_, err := svc.Update(ids[2], userID, UpdateFamilyMemberRequest{Name: "C", IsEnabled: boolPtr(false)})
			return err
		default:
			return svc.Delete(ids[0], userID)
		}
	})
	assertSingleFamilyDefault(t, svc, userID)
	for i, id := range ids {
		member, err := svc.GetByID(id, userID)
		if err != nil || member.IsEnabled != (i == 1) || member.IsDefault != (i == 1) {
			t.Fatalf("member %d lost a concurrent change: %+v, %v", i, member, err)
		}
	}
}

func assertSingleFamilyDefault(t *testing.T, svc *FamilyMemberService, userID uint) {
	t.Helper()
	list, err := svc.List(userID)
	if err != nil {
		t.Fatal(err)
	}
	defaults := 0
	for _, member := range list {
		if member.IsDefault {
			defaults++
			if !member.IsEnabled {
				t.Errorf("default member %s is disabled", member.ID)
			}
		}
	}
	if defaults != 1 {
		t.Fatalf("default count = %d, want exactly 1 (members=%+v)", defaults, list)
	}
}
