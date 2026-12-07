package service

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/sky/personal-ledger/internal/database"
	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/repository"
	"gorm.io/gorm"
)

func insertAIRecoveryReport(t *testing.T, svc *AIReportService, userID uint, status string) *model.AIReport {
	t.Helper()
	report := &model.AIReport{
		UserID: userID, ReportType: "weekly",
		PeriodStart: time.Date(2026, 5, 18, 0, 0, 0, 0, time.Local),
		PeriodEnd:   time.Date(2026, 5, 24, 0, 0, 0, 0, time.Local),
		Status:      status, SnapshotJSON: `{"expense_total":120}`,
	}
	if status == "completed" {
		report.ContentJSON = `{"summary":"historical report"}`
	}
	if err := svc.repo.Create(report); err != nil {
		t.Fatal(err)
	}
	return report
}

func TestAIReportRecoveryGetReconcilesWithoutListing(t *testing.T) {
	svc, _, userID := newAIReportTestServices(t)
	orphan := insertAIRecoveryReport(t, svc, userID, "running")
	report, err := svc.Get(orphan.ID, userID)
	if err != nil {
		t.Fatal(err)
	}
	if report.Status != "failed" || report.ErrorMessage == "" {
		t.Fatalf("detail still blocks retry: status=%q error=%q", report.Status, report.ErrorMessage)
	}
}

func TestAIReportRecoverySchedulerChecksEvenWhenDisabled(t *testing.T) {
	svc, providers, userID := newAIReportTestServices(t)
	orphan := insertAIRecoveryReport(t, svc, userID, "running")
	repos := repository.NewRepositories(providers.repo.DB())
	scheduler := NewAIReportScheduler(svc, repos.System, repos.User)
	if results := scheduler.CheckAndGenerate(); len(results) != 0 {
		t.Fatalf("disabled schedule generated reports: %+v", results)
	}
	stored, err := svc.repo.GetByID(orphan.ID)
	if err != nil {
		t.Fatal(err)
	}
	if stored.Status != "failed" {
		t.Fatalf("startup/periodic check left orphan %q while automatic reports are disabled", stored.Status)
	}
}

func startAIRecoveryGeneration(svc *AIReportService, userID uint) <-chan aiRecoveryGeneration {
	done := make(chan aiRecoveryGeneration, 1)
	go func() {
		report, err := svc.Generate(userID, GenerateAIReportRequest{
			ReportType: "weekly", PeriodStart: "2026-05-18", PeriodEnd: "2026-05-24",
		})
		done <- aiRecoveryGeneration{report, err}
	}()
	return done
}

func TestAIReportRecoveryManualGenerationReconcilesBeforeProviderCall(t *testing.T) {
	baseURL, entered, unblock, calls := blockingAIRecoveryProvider(t)
	svc, providers, userID := newAIReportTestServices(t)
	seedAIReportFacts(t, providers, userID, baseURL)
	orphan := insertAIRecoveryReport(t, svc, userID, "running")
	done := startAIRecoveryGeneration(svc, userID)
	awaitAIRecoveryProvider(t, entered)
	stored, err := svc.repo.GetByID(orphan.ID)
	if err != nil {
		t.Fatal(err)
	}
	unblock()
	result := awaitAIRecoveryGeneration(t, done)
	if stored.Status != "failed" {
		t.Errorf("manual generation left a prior orphan %q", stored.Status)
	}
	if result.err != nil || calls.Load() != 1 {
		t.Fatalf("manual request failed or was duplicated: err=%v calls=%d", result.err, calls.Load())
	}
}

func TestAIReportRecoveryFinalPersistenceFailureCanBeCheckedAndRetried(t *testing.T) {
	server, calls := newCountingAIReportServer(t)
	svc, providers, userID := newAIReportTestServices(t)
	seedAIReportFacts(t, providers, userID, server.URL)
	db := providers.repo.DB()
	if err := db.Exec(`CREATE TRIGGER ai_reject_completed BEFORE UPDATE OF status ON ai_reports
		WHEN NEW.status = 'completed' BEGIN SELECT RAISE(FAIL, 'controlled terminal write failure'); END`).Error; err != nil {
		t.Fatal(err)
	}
	req := GenerateAIReportRequest{ReportType: "weekly", PeriodStart: "2026-05-18", PeriodEnd: "2026-05-24"}
	if _, err := svc.Generate(userID, req); err == nil {
		t.Fatal("terminal database write failure was hidden")
	}
	reports, err := svc.List(userID)
	if err != nil || len(reports) != 1 || reports[0].Status != "failed" || reports[0].ErrorMessage == "" {
		t.Fatalf("failed final write did not converge: reports=%+v err=%v", reports, err)
	}
	if calls.Load() != 1 {
		t.Fatal("status check repeated the model request")
	}
	oldID := reports[0].ID
	if err := db.Exec("DROP TRIGGER ai_reject_completed").Error; err != nil {
		t.Fatal(err)
	}
	retried, err := svc.Generate(userID, req)
	if err != nil || retried == nil || retried.ID == oldID || retried.Status != "completed" || calls.Load() != 2 {
		t.Fatalf("explicit retry did not create one new completed report: report=%+v err=%v calls=%d", retried, err, calls.Load())
	}
	old, err := svc.repo.GetByID(oldID)
	if err != nil || old.Status != "failed" {
		t.Fatal("retry deleted or rewrote the failed historical record")
	}
}

func TestAIReportRecoveryFailureToPersistFailureRemainsUnconfirmed(t *testing.T) {
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		calls.Add(1)
		w.WriteHeader(http.StatusBadGateway)
	}))
	t.Cleanup(server.Close)
	svc, providers, userID := newAIReportTestServices(t)
	seedAIReportFacts(t, providers, userID, server.URL)
	db := providers.repo.DB()
	if err := db.Exec(`CREATE TRIGGER ai_reject_failed BEFORE UPDATE OF status ON ai_reports
		WHEN NEW.status = 'failed' BEGIN SELECT RAISE(FAIL, 'controlled failure state write failure'); END`).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Generate(userID, GenerateAIReportRequest{
		ReportType: "weekly", PeriodStart: "2026-05-18", PeriodEnd: "2026-05-24",
	}); err == nil {
		t.Fatal("provider failure was hidden")
	}
	if reports, err := svc.List(userID); err == nil || reports != nil {
		t.Fatalf("unpersisted recovery must not be returned as a confirmed failure: reports=%+v err=%v", reports, err)
	}
	var stored model.AIReport
	if err := db.First(&stored).Error; err != nil || stored.Status != "running" {
		t.Fatalf("unexpected state while storage is rejecting recovery: status=%q err=%v", stored.Status, err)
	}
	if err := db.Exec("DROP TRIGGER ai_reject_failed").Error; err != nil {
		t.Fatal(err)
	}
	report, err := svc.Get(stored.ID, userID)
	if err != nil || report.Status != "failed" || calls.Load() != 1 {
		t.Fatalf("storage recovery did not converge without another model call: report=%+v err=%v calls=%d", report, err, calls.Load())
	}
}

func TestAIReportRecoveryRejectsDeletingAnActiveRequest(t *testing.T) {
	baseURL, entered, unblock, _ := blockingAIRecoveryProvider(t)
	svc, providers, userID := newAIReportTestServices(t)
	seedAIReportFacts(t, providers, userID, baseURL)
	done := startAIRecoveryGeneration(svc, userID)
	awaitAIRecoveryProvider(t, entered)
	var active model.AIReport
	if err := providers.repo.DB().First(&active).Error; err != nil {
		t.Fatal(err)
	}
	deleteErr := svc.Delete(active.ID, userID)
	unblock()
	result := awaitAIRecoveryGeneration(t, done)
	if deleteErr == nil {
		t.Error("active report deletion was allowed")
	}
	if result.err != nil || result.report == nil || result.report.Status != "completed" {
		t.Fatalf("active report was damaged: %+v", result)
	}
}

func TestAIReportRecoveryProtectsActiveAcrossServiceObjects(t *testing.T) {
	for _, pool := range []string{"shared", "independent"} {
		t.Run(pool, func(t *testing.T) {
			baseURL, entered, unblock, calls := blockingAIRecoveryProvider(t)
			svc, providers, userID := newAIReportTestServices(t)
			seedAIReportFacts(t, providers, userID, baseURL)
			done := startAIRecoveryGeneration(svc, userID)
			awaitAIRecoveryProvider(t, entered)
			db := providers.repo.DB().Session(&gorm.Session{NewDB: true})
			if pool == "independent" {
				var files []struct{ File string }
				if err := db.Raw("PRAGMA database_list").Scan(&files).Error; err != nil || len(files) == 0 {
					t.Fatalf("find temporary database path: files=%+v err=%v", files, err)
				}
				var err error
				db, err = database.Init(files[0].File)
				if err != nil {
					t.Fatal(err)
				}
				sqlDB, err := db.DB()
				if err != nil {
					t.Fatal(err)
				}
				defer sqlDB.Close()
			}
			repos := repository.NewRepositories(db)
			reader := NewAIReportService(repos.AIReport, repos.AIProvider, repos.Transaction,
				repos.Category, repos.FamilyMember, NewOpenAICompatibleClient(nil, true))
			reports, err := reader.List(userID)
			if err != nil || len(reports) != 1 {
				t.Fatalf("second service cannot read active report: reports=%+v err=%v", reports, err)
			}
			if reports[0].Status != "running" {
				t.Errorf("second service classified a live request as %q", reports[0].Status)
			}
			NewAIReportScheduler(reader, repos.System, repos.User).CheckAndGenerate()
			if err := reader.Delete(reports[0].ID, userID); err == nil {
				t.Error("second service could delete a live request")
			}
			unblock()
			result := awaitAIRecoveryGeneration(t, done)
			if result.err != nil || result.report == nil || result.report.Status != "completed" || calls.Load() != 1 {
				t.Fatalf("second service damaged generation: result=%+v calls=%d", result, calls.Load())
			}
		})
	}
}

func TestAIReportRecoveryProtectsCommittedCreateBeforeActivityRegistration(t *testing.T) {
	baseURL, entered, unblock, calls := blockingAIRecoveryProvider(t)
	svc, providers, userID := newAIReportTestServices(t)
	seedAIReportFacts(t, providers, userID, baseURL)
	committed := make(chan struct{})
	finishCreate := make(chan struct{})
	var once sync.Once
	releaseCreate := func() { once.Do(func() { close(finishCreate) }) }
	t.Cleanup(releaseCreate)
	db := providers.repo.DB()
	if err := db.Callback().Create().After("gorm:commit_or_rollback_transaction").Register("test:pause_ai_committed_create", func(tx *gorm.DB) {
		if tx.Statement.Table == "ai_reports" && tx.Error == nil {
			close(committed)
			<-finishCreate
		}
	}); err != nil {
		t.Fatal(err)
	}
	done := startAIRecoveryGeneration(svc, userID)
	select {
	case <-committed:
	case <-time.After(3 * time.Second):
		t.Fatal("AI running row was not committed")
	}
	var active model.AIReport
	if err := db.First(&active).Error; err != nil || active.Status != "running" {
		t.Fatalf("fixture did not expose the committed running row: report=%+v err=%v", active, err)
	}
	listStarted := make(chan struct{})
	listDone := make(chan aiRecoveryGeneration, 1)
	go func() {
		close(listStarted)
		reports, err := svc.List(userID)
		var report *AIReportResponse
		if len(reports) == 1 {
			report = &reports[0]
		}
		listDone <- aiRecoveryGeneration{report, err}
	}()
	<-listStarted
	select {
	case result := <-listDone:
		t.Errorf("list crossed the unfinished registration boundary: %+v", result)
		listDone <- result
	case <-time.After(50 * time.Millisecond):
	}
	releaseCreate()
	awaitAIRecoveryProvider(t, entered)
	result := awaitAIRecoveryGeneration(t, listDone)
	if result.err != nil || result.report == nil || result.report.Status != "running" {
		t.Errorf("new running row was incorrectly recovered: %+v", result)
	}
	unblock()
	generated := awaitAIRecoveryGeneration(t, done)
	if generated.err != nil || generated.report == nil || generated.report.Status != "completed" || calls.Load() != 1 {
		t.Fatalf("generation failed across registration boundary: %+v", generated)
	}
}

func newAIRecoveryBackupService(db *gorm.DB) *BackupService {
	repos := repository.NewRepositories(db)
	return NewBackupService(db, repos.Account, repos.Category, repos.Transaction, repos.Budget,
		repos.Reminder, repos.Lending, repos.Template, repos.Notification, repos.Tag, repos.User,
		repos.FamilyMember, repos.AIReport)
}

func TestAIReportRecoveryRestoredRunningProtectsLiveTaskAndRecoversAfterCompletion(t *testing.T) {
	baseURL, entered, unblock, calls := blockingAIRecoveryProvider(t)
	svc, providers, userID := newAIReportTestServices(t)
	seedAIReportFacts(t, providers, userID, baseURL)
	done := startAIRecoveryGeneration(svc, userID)
	awaitAIRecoveryProvider(t, entered)
	backupSvc := newAIRecoveryBackupService(providers.repo.DB())
	backup, err := backupSvc.CreateBackup(userID)
	if err != nil {
		t.Fatal(err)
	}
	if len(backup.AIReports) != 1 || backup.AIReports[0].Status != "running" {
		t.Fatal("backup did not capture the running task")
	}
	file := writeBackupFile(t, backup)
	if err := backupSvc.RestoreBackup(userID, file); err != nil {
		t.Fatal(err)
	}
	reports, err := svc.List(userID)
	if err != nil || len(reports) != 1 || reports[0].Status != "running" {
		t.Fatalf("restore lost live task protection: reports=%+v err=%v", reports, err)
	}
	unblock()
	result := awaitAIRecoveryGeneration(t, done)
	if result.err != nil || result.report == nil || result.report.Status != "completed" {
		t.Fatalf("restored live task could not finish: %+v", result)
	}
	// The same backup has no live owner once that request has returned.
	if err := backupSvc.RestoreBackup(userID, file); err != nil {
		t.Fatal(err)
	}
	report, err := svc.Get(backup.AIReports[0].ID, userID)
	if err != nil || report.Status != "failed" || calls.Load() != 1 {
		t.Fatalf("restored orphan was not recovered without generation: report=%+v err=%v calls=%d", report, err, calls.Load())
	}
}

func TestAIReportRecoveryLateResultCannotOverwriteRestoredHistory(t *testing.T) {
	for _, restored := range []string{"missing", "completed", "failed", "changed_snapshot"} {
		t.Run(restored, func(t *testing.T) {
			baseURL, entered, unblock, calls := blockingAIRecoveryProvider(t)
			svc, providers, userID := newAIReportTestServices(t)
			seedAIReportFacts(t, providers, userID, baseURL)
			done := startAIRecoveryGeneration(svc, userID)
			awaitAIRecoveryProvider(t, entered)
			backupSvc := newAIRecoveryBackupService(providers.repo.DB())
			backup, err := backupSvc.CreateBackup(userID)
			if err != nil {
				t.Fatal(err)
			}
			id := backup.AIReports[0].ID
			switch restored {
			case "missing":
				backup.AIReports = nil
			case "completed":
				backup.AIReports[0].Status = "completed"
				backup.AIReports[0].ContentJSON = `{"summary":"restored historical report"}`
			case "failed":
				backup.AIReports[0].Status = "failed"
				backup.AIReports[0].ErrorMessage = "restored failure"
			case "changed_snapshot":
				backup.AIReports[0].SnapshotJSON = `{"expense_total":999}`
			}
			if err := backupSvc.RestoreBackup(userID, writeBackupFile(t, backup)); err != nil {
				t.Fatal(err)
			}
			if restored != "missing" {
				if err := svc.Delete(id, userID); !errors.Is(err, ErrAIReportRunning) {
					t.Errorf("restored row with an active request was deletable: %v", err)
				}
			}
			unblock()
			result := awaitAIRecoveryGeneration(t, done)
			if result.err == nil {
				t.Error("late result was accepted after its persisted task was replaced")
			}
			stored, err := svc.Get(id, userID)
			switch restored {
			case "missing":
				if !errors.Is(err, ErrAIReportNotFound) {
					t.Fatalf("late result resurrected a removed report: report=%+v err=%v", stored, err)
				}
			case "completed":
				if err != nil || !strings.Contains(stored.ContentJSON, "restored historical report") {
					t.Fatalf("late result overwrote restored history: report=%+v err=%v", stored, err)
				}
			case "failed":
				if err != nil || stored.Status != "failed" || stored.ErrorMessage != "restored failure" {
					t.Fatalf("late result overwrote restored failure: report=%+v err=%v", stored, err)
				}
			case "changed_snapshot":
				if err != nil || stored.SnapshotJSON != `{"expense_total":999}` || stored.Status != "failed" {
					t.Fatalf("late result overwrote restored facts: report=%+v err=%v", stored, err)
				}
			}
			if calls.Load() != 1 {
				t.Fatal("backup recovery repeated the model request")
			}
		})
	}
}

func TestAIReportRecoveryFailsOrphanedRunningAndPendingOnList(t *testing.T) {
	svc, _, userID := newAIReportTestServices(t)
	running := insertAIRecoveryReport(t, svc, userID, "running")
	pending := insertAIRecoveryReport(t, svc, userID, "pending")
	completed := insertAIRecoveryReport(t, svc, userID, "completed")
	failed := insertAIRecoveryReport(t, svc, userID, "failed")
	otherUser := insertAIRecoveryReport(t, svc, userID+1, "running")

	reports, err := svc.List(userID)
	if err != nil {
		t.Fatal(err)
	}
	if len(reports) != 4 {
		t.Fatalf("recovery changed report history: got %d reports, want 4", len(reports))
	}
	for _, original := range []*model.AIReport{running, pending} {
		stored, err := svc.repo.GetByID(original.ID)
		if err != nil {
			t.Fatal(err)
		}
		if stored.Status != "failed" || stored.ErrorMessage == "" {
			t.Errorf("orphan %s: status=%q error=%q, want persisted failure with explanation", original.Status, stored.Status, stored.ErrorMessage)
		}
		if stored.SnapshotJSON != original.SnapshotJSON {
			t.Error("recovery changed historical financial facts")
		}
	}
	for _, original := range []*model.AIReport{completed, failed, otherUser} {
		stored, err := svc.repo.GetByID(original.ID)
		if err != nil {
			t.Fatal(err)
		}
		if stored.Status != original.Status || stored.ContentJSON != original.ContentJSON || !stored.UpdatedAt.Equal(original.UpdatedAt) {
			t.Errorf("recovery changed an unrelated report %s", original.ID)
		}
	}
}

type aiRecoveryGeneration struct {
	report *AIReportResponse
	err    error
}

func blockingAIRecoveryProvider(t *testing.T) (string, <-chan struct{}, func(), *atomic.Int32) {
	t.Helper()
	entered := make(chan struct{}, 4)
	release := make(chan struct{})
	var once sync.Once
	unblock := func() { once.Do(func() { close(release) }) }
	calls := &atomic.Int32{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		entered <- struct{}{}
		select {
		case <-release:
		case <-r.Context().Done():
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"{\"summary\":\"controlled report\"}"}}]}`))
	}))
	t.Cleanup(server.Close)
	t.Cleanup(unblock)
	return server.URL, entered, unblock, calls
}

func awaitAIRecoveryProvider(t *testing.T, entered <-chan struct{}) {
	t.Helper()
	select {
	case <-entered:
	case <-time.After(3 * time.Second):
		t.Fatal("controlled provider was not called")
	}
}

func awaitAIRecoveryGeneration(t *testing.T, done <-chan aiRecoveryGeneration) aiRecoveryGeneration {
	t.Helper()
	select {
	case result := <-done:
		return result
	case <-time.After(3 * time.Second):
		t.Fatal("generation did not finish")
		return aiRecoveryGeneration{}
	}
}

func TestAIReportRecoveryProtectsActiveRequestDuringConcurrentLists(t *testing.T) {
	baseURL, entered, unblock, calls := blockingAIRecoveryProvider(t)
	svc, providers, userID := newAIReportTestServices(t)
	seedAIReportFacts(t, providers, userID, baseURL)
	orphan := insertAIRecoveryReport(t, svc, userID, "running")
	done := make(chan aiRecoveryGeneration, 1)
	go func() {
		report, err := svc.Generate(userID, GenerateAIReportRequest{
			ReportType: "weekly", PeriodStart: "2026-05-18", PeriodEnd: "2026-05-24",
		})
		done <- aiRecoveryGeneration{report, err}
	}()
	awaitAIRecoveryProvider(t, entered)
	var active model.AIReport
	db := providers.repo.DB()
	if err := db.Where("id <> ?", orphan.ID).First(&active).Error; err != nil {
		t.Fatal(err)
	}
	// Age is deliberately misleading: a live request must remain protected.
	if err := db.Model(&active).UpdateColumn("updated_at", time.Now().Add(-365*24*time.Hour)).Error; err != nil {
		t.Fatal(err)
	}

	var readers sync.WaitGroup
	for i := 0; i < 12; i++ {
		readers.Add(1)
		go func() {
			defer readers.Done()
			reports, err := svc.List(userID)
			if err != nil {
				t.Error(err)
				return
			}
			for _, report := range reports {
				if report.ID == active.ID && report.Status != "running" {
					t.Errorf("active request incorrectly recovered: %+v", report)
				}
				if report.ID == orphan.ID && report.Status != "failed" {
					t.Errorf("orphan remains %q during concurrent list reads", report.Status)
				}
			}
		}()
	}
	readers.Wait()
	unblock()
	result := awaitAIRecoveryGeneration(t, done)
	if result.err != nil || result.report == nil || result.report.Status != "completed" || calls.Load() != 1 {
		t.Fatalf("active generation did not complete exactly once: result=%+v calls=%d", result, calls.Load())
	}
	stored, err := svc.repo.GetByID(active.ID)
	if err != nil && err != gorm.ErrRecordNotFound {
		t.Fatal(err)
	}
	if stored == nil || stored.Status != "completed" {
		t.Fatal("active result was not persisted")
	}
}
