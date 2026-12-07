package service

import (
	"errors"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/sky/personal-ledger/internal/model"
	"github.com/sky/personal-ledger/internal/repository"
	"gorm.io/gorm"
)

func newAIRecoveryScheduleFixture(t *testing.T) (*AIReportService, *AIReportScheduler, uint, *atomic.Int32) {
	t.Helper()
	server, calls := newCountingAIReportServer(t)
	svc, providers, userID := newAIReportTestServices(t)
	seedAIReportFacts(t, providers, userID, server.URL)
	repos := repository.NewRepositories(providers.repo.DB())
	scheduler := NewAIReportScheduler(svc, repos.System, repos.User)
	scheduler.now = func() time.Time { return time.Date(2026, 5, 30, 8, 0, 0, 0, time.Local) }
	if err := scheduler.SaveSettings(&AIReportScheduleSettings{
		Enabled: true, WeeklyEnabled: true, MonthlyEnabled: false, Hour: 8,
	}); err != nil {
		t.Fatal(err)
	}
	return svc, scheduler, userID, calls
}

func insertAIRecoveryScheduleReport(t *testing.T, svc *AIReportService, userID uint, reportType, from, to, status, message string) *model.AIReport {
	t.Helper()
	start, end, err := parseAIReportPeriod(from, to)
	if err != nil {
		t.Fatal(err)
	}
	report := &model.AIReport{
		UserID: userID, ReportType: reportType, PeriodStart: start, PeriodEnd: end,
		Status: status, ErrorMessage: message, SnapshotJSON: `{"expense_total":120}`,
	}
	if err := svc.repo.Create(report); err != nil {
		t.Fatal(err)
	}
	return report
}

func rejectAIRecoveryScheduleCompletion(t *testing.T, db *gorm.DB) {
	t.Helper()
	if err := db.Exec(`CREATE TRIGGER ai_reject_schedule_completion BEFORE UPDATE OF value ON system_settings
		WHEN NEW."key" = 'ai_report_schedule' AND NEW.value <> OLD.value
		BEGIN SELECT RAISE(FAIL, 'controlled schedule completion write failure'); END`).Error; err != nil {
		t.Fatal(err)
	}
}

func TestAIReportSchedulerRecoveryEnabledStartDoesNotRedispatchInterruptedPeriod(t *testing.T) {
	svc, scheduler, userID, calls := newAIRecoveryScheduleFixture(t)
	orphan := insertAIRecoveryScheduleReport(t, svc, userID, "weekly", "2026-05-18", "2026-05-24", "running", "")
	db := svc.txs.DB()
	rejectAIRecoveryScheduleCompletion(t, db)
	completionAttempts := make(chan struct{}, 4)
	if err := db.Callback().Update().After("gorm:commit_or_rollback_transaction").Register("test:ai_schedule_completion_attempt", func(tx *gorm.DB) {
		if tx.Statement.Table == "system_settings" && tx.Error != nil {
			completionAttempts <- struct{}{}
		}
	}); err != nil {
		t.Fatal(err)
	}
	for launch := 0; launch < 2; launch++ {
		// Exercise Start -> run -> CheckAndGenerate with automatic generation on.
		runner := NewAIReportScheduler(svc, scheduler.systemRepo, scheduler.userRepo)
		runner.now = scheduler.now
		runner.Start()
		select {
		case <-completionAttempts:
		case <-time.After(3 * time.Second):
			runner.Stop()
			t.Fatal("enabled startup never attempted to record the due-period result")
		}
		runner.Stop()
		settings, err := scheduler.GetSettings()
		if err != nil || !settings.Enabled || settings.LastWeeklyRun != "" {
			t.Fatalf("fixture did not preserve enabled schedule with missing completion marker: settings=%+v err=%v", settings, err)
		}
	}
	if calls.Load() != 0 {
		t.Errorf("enabled startup repeated the interrupted model request %d times, want 0", calls.Load())
	}
	reports, err := svc.List(userID)
	if err != nil || len(reports) != 1 || reports[0].ID != orphan.ID || reports[0].Status != "failed" {
		t.Fatalf("startup should preserve only the interrupted history: reports=%+v err=%v", reports, err)
	}
}

func TestAIReportSchedulerRecoveryRunNowSkipsInterruptedPeriodWithoutCompletionMarker(t *testing.T) {
	for _, reportType := range []string{"weekly", "monthly"} {
		t.Run(reportType, func(t *testing.T) {
			svc, scheduler, userID, calls := newAIRecoveryScheduleFixture(t)
			from, to := "2026-05-18", "2026-05-24"
			if reportType == "monthly" {
				from, to = "2026-04-01", "2026-04-30"
				if err := scheduler.SaveSettings(&AIReportScheduleSettings{
					Enabled: true, WeeklyEnabled: false, MonthlyEnabled: true, Hour: 8,
				}); err != nil {
					t.Fatal(err)
				}
			}
			orphan := insertAIRecoveryScheduleReport(t, svc, userID, reportType, from, to, "running", "")
			rejectAIRecoveryScheduleCompletion(t, svc.txs.DB())
			for attempt := 0; attempt < 2; attempt++ {
				results, err := scheduler.TriggerDueReports()
				if err == nil {
					t.Error("controlled completion-marker failure was hidden")
				}
				if len(results) != 1 || results[0].Attempted != 1 || results[0].Skipped != 1 || results[0].Succeeded != 0 || results[0].Failed != 0 {
					t.Errorf("RunNow did not skip the interrupted period: %+v", results)
				}
			}
			if calls.Load() != 0 {
				t.Errorf("RunNow repeated the interrupted model request %d times, want 0", calls.Load())
			}
			reports, err := svc.List(userID)
			if err != nil || len(reports) != 1 || reports[0].ID != orphan.ID || reports[0].Status != "failed" {
				t.Fatalf("RunNow changed interrupted report history: reports=%+v err=%v", reports, err)
			}
		})
	}
}

func TestAIReportSchedulerRecoveryAllowsExplicitManualRetry(t *testing.T) {
	svc, scheduler, userID, calls := newAIRecoveryScheduleFixture(t)
	orphan := insertAIRecoveryScheduleReport(t, svc, userID, "weekly", "2026-05-18", "2026-05-24", "running", "")
	scheduler.CheckAndGenerate()
	if calls.Load() != 0 {
		t.Errorf("automatic check called the model %d times before manual confirmation", calls.Load())
	}
	report, err := svc.Generate(userID, GenerateAIReportRequest{
		ReportType: "weekly", PeriodStart: "2026-05-18", PeriodEnd: "2026-05-24",
	})
	if err != nil || report == nil || report.Status != "completed" || report.ID == orphan.ID || calls.Load() != 1 {
		t.Fatalf("manual retry was blocked or duplicated: report=%+v err=%v calls=%d", report, err, calls.Load())
	}
	stored, err := svc.repo.GetByID(orphan.ID)
	if err != nil || stored.Status != "failed" {
		t.Fatal("manual retry lost interrupted history")
	}
}

func TestAIReportSchedulerRecoveryDeletedInterruptedPeriodRequiresExplicitManualRetry(t *testing.T) {
	for _, dispatch := range []string{"automatic", "run_now"} {
		t.Run(dispatch, func(t *testing.T) {
			svc, scheduler, userID, calls := newAIRecoveryScheduleFixture(t)
			orphan := insertAIRecoveryScheduleReport(t, svc, userID, "weekly", "2026-05-18", "2026-05-24", "running", "")
			recovered, err := svc.Get(orphan.ID, userID)
			if err != nil || recovered.Status != "failed" {
				t.Fatalf("recover interrupted report: report=%+v err=%v", recovered, err)
			}
			if err := svc.Delete(orphan.ID, userID); err != nil {
				t.Fatalf("delete recovered report: %v", err)
			}
			if _, err := svc.Get(orphan.ID, userID); !errors.Is(err, ErrAIReportNotFound) {
				t.Fatalf("deleted report remained visible: %v", err)
			}
			if err := svc.Delete(orphan.ID, userID); !errors.Is(err, ErrAIReportNotFound) {
				t.Fatalf("deleted report accepted another delete: %v", err)
			}
			settings, err := scheduler.GetSettings()
			if err != nil || !settings.Enabled || settings.LastWeeklyRun != "" {
				t.Fatalf("expected enabled schedule without completion marker: settings=%+v err=%v", settings, err)
			}
			var results []AIReportScheduleRunResult
			if dispatch == "automatic" {
				results = scheduler.CheckAndGenerate()
			} else {
				results, err = scheduler.TriggerDueReports()
				if err != nil {
					t.Fatal(err)
				}
			}
			if calls.Load() != 0 {
				t.Fatalf("deleting interrupted history repeated the model request via %s: calls=%d, want 0", dispatch, calls.Load())
			}
			if len(results) != 1 || results[0].Attempted != 1 || results[0].Skipped != 1 || results[0].Succeeded != 0 || results[0].Failed != 0 {
				t.Fatalf("deleted interrupted period was not skipped: %+v", results)
			}
			visible, err := svc.List(userID)
			if err != nil || len(visible) != 0 {
				t.Fatalf("deleted interrupted report reappeared: reports=%+v err=%v", visible, err)
			}
			manual, err := svc.Generate(userID, GenerateAIReportRequest{
				ReportType: "weekly", PeriodStart: "2026-05-18", PeriodEnd: "2026-05-24",
			})
			if err != nil || manual == nil || manual.Status != "completed" || manual.ID == orphan.ID || calls.Load() != 1 {
				t.Fatalf("explicit manual retry was blocked or duplicated: report=%+v err=%v calls=%d", manual, err, calls.Load())
			}
			visible, err = svc.List(userID)
			if err != nil || len(visible) != 1 || visible[0].ID != manual.ID {
				t.Fatalf("manual retry changed deleted report visibility: reports=%+v err=%v", visible, err)
			}
			var tombstone model.AIReport
			if err := svc.txs.DB().Unscoped().First(&tombstone, "id = ?", orphan.ID).Error; err != nil {
				t.Fatal(err)
			}
			if !tombstone.DeletedAt.Valid || tombstone.Status != "failed" || tombstone.ErrorMessage != recovered.ErrorMessage {
				t.Fatalf("dispatch or manual retry changed the interrupted tombstone: %+v", tombstone)
			}
		})
	}
}

func TestAIReportSchedulerRecoveryDoesNotSuppressUnrelatedOrOrdinaryPeriods(t *testing.T) {
	for _, fixture := range []struct {
		name, reportType, from, to, status, message string
		otherUser                                   bool
		deleted                                     bool
	}{
		{name: "normal_new_period"},
		{name: "other_user", reportType: "weekly", from: "2026-05-18", to: "2026-05-24", status: "failed", message: aiReportInterruptedMessage, otherUser: true},
		{name: "other_type", reportType: "budget", from: "2026-05-18", to: "2026-05-24", status: "failed", message: aiReportInterruptedMessage},
		{name: "previous_week", reportType: "weekly", from: "2026-05-11", to: "2026-05-17", status: "failed", message: aiReportInterruptedMessage},
		{name: "ordinary_failure", reportType: "weekly", from: "2026-05-18", to: "2026-05-24", status: "failed", message: "provider returned status 502"},
		{name: "deleted_other_user", reportType: "weekly", from: "2026-05-18", to: "2026-05-24", status: "failed", message: aiReportInterruptedMessage, otherUser: true, deleted: true},
		{name: "deleted_other_type", reportType: "budget", from: "2026-05-18", to: "2026-05-24", status: "failed", message: aiReportInterruptedMessage, deleted: true},
		{name: "deleted_other_start", reportType: "weekly", from: "2026-05-17", to: "2026-05-24", status: "failed", message: aiReportInterruptedMessage, deleted: true},
		{name: "deleted_other_end", reportType: "weekly", from: "2026-05-18", to: "2026-05-25", status: "failed", message: aiReportInterruptedMessage, deleted: true},
		{name: "deleted_ordinary_failure", reportType: "weekly", from: "2026-05-18", to: "2026-05-24", status: "failed", message: "provider returned status 502", deleted: true},
	} {
		t.Run(fixture.name, func(t *testing.T) {
			svc, scheduler, userID, calls := newAIRecoveryScheduleFixture(t)
			if fixture.reportType != "" {
				owner := userID
				if fixture.otherUser {
					owner++
				}
				report := insertAIRecoveryScheduleReport(t, svc, owner, fixture.reportType, fixture.from, fixture.to, fixture.status, fixture.message)
				if fixture.deleted {
					if err := svc.repo.Delete(report); err != nil {
						t.Fatal(err)
					}
				}
			}
			results := scheduler.CheckAndGenerate()
			if len(results) != 1 || results[0].Succeeded != 1 || results[0].Skipped != 0 || calls.Load() != 1 {
				t.Fatalf("normal dispatch was suppressed: results=%+v calls=%d", results, calls.Load())
			}
		})
	}
}

func TestAIReportSchedulerRecoveryRechecksAfterWaitingForFailedFinalWrite(t *testing.T) {
	baseURL, entered, unblock, calls := blockingAIRecoveryProvider(t)
	svc, providers, userID := newAIReportTestServices(t)
	seedAIReportFacts(t, providers, userID, baseURL)
	db := providers.repo.DB()
	if err := db.Exec(`CREATE TRIGGER ai_reject_waited_completion BEFORE UPDATE OF status ON ai_reports
		WHEN NEW.status = 'completed' BEGIN SELECT RAISE(FAIL, 'controlled final write failure'); END`).Error; err != nil {
		t.Fatal(err)
	}
	repos := repository.NewRepositories(db)
	scheduler := NewAIReportScheduler(svc, repos.System, repos.User)
	scheduler.now = func() time.Time { return time.Date(2026, 5, 30, 8, 0, 0, 0, time.Local) }
	if err := scheduler.SaveSettings(&AIReportScheduleSettings{Enabled: true, WeeklyEnabled: true, Hour: 8}); err != nil {
		t.Fatal(err)
	}
	manual := startAIRecoveryGeneration(svc, userID)
	awaitAIRecoveryProvider(t, entered)
	provider, err := svc.selectProvider(userID, "")
	if err != nil {
		t.Fatal(err)
	}
	type dispatchResult struct {
		results []AIReportScheduleRunResult
		err     error
	}
	dispatched := make(chan dispatchResult, 1)
	go func() {
		results, err := scheduler.TriggerDueReports()
		dispatched <- dispatchResult{results, err}
	}()
	// Use the existing lock only to arrange a waiter; assert actual model calls
	// and persisted report state rather than the lock's private structure.
	deadline := time.Now().Add(3 * time.Second)
	for {
		waiting := false
		aiReportGenerationLocks.Lock()
		for key, entry := range aiReportGenerationLocks.entries {
			if strings.Contains(key, provider.ID) && entry.refs >= 2 {
				waiting = true
			}
		}
		aiReportGenerationLocks.Unlock()
		if waiting {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("scheduled generation did not wait behind the live manual request")
		}
		<-time.After(5 * time.Millisecond)
	}
	unblock()
	manualResult := awaitAIRecoveryGeneration(t, manual)
	if manualResult.err == nil {
		t.Fatal("controlled final write failure was hidden")
	}
	select {
	case result := <-dispatched:
		if result.err != nil || len(result.results) != 1 || result.results[0].Skipped != 1 || result.results[0].Succeeded != 0 {
			t.Errorf("waited dispatch did not skip the newly interrupted period: %+v", result)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("scheduled dispatch did not finish")
	}
	if calls.Load() != 1 {
		t.Fatalf("scheduler repeated the provider call after a final persistence failure: got %d total calls, want only the manual call", calls.Load())
	}
}
