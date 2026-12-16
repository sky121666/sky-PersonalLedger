package handler

import (
	"strings"

	"github.com/sky/personal-ledger/internal/config"
	"github.com/sky/personal-ledger/internal/middleware"
	"github.com/sky/personal-ledger/internal/service"

	"github.com/gin-gonic/gin"
)

type Handlers struct {
	NetWorth     *NetWorthHandler
	Inventory    *InventoryHandler
	Auth         *AuthHandler
	Account      *AccountHandler
	Category     *CategoryHandler
	Transaction  *TransactionHandler
	Import       *TransactionImportHandler
	Budget       *BudgetHandler
	Reminder     *ReminderHandler
	Statistics   *StatisticsHandler
	Template     *TemplateHandler
	Backup       *BackupHandler
	Notification *NotificationHandler
	Lending      *LendingHandler
	Export       *ExportHandler
	System       *SystemHandler
	Upload       *UploadHandler
	AccountLog   *AccountLogHandler
	Tag          *TagHandler
	APIToken     *APITokenHandler
	Setup        *SetupHandler
	Family       *FamilyHandler
	AI           *AIHandler
	Health       *HealthHandler
	Debt         *DebtHandler
	setupToken   string
}

func NewHandlers(services *service.Services, backupScheduler *service.BackupScheduler, rateLimiter *middleware.RateLimiter, cfg *config.Config) *Handlers {
	secureBrowserCookies := cfg != nil && strings.EqualFold(strings.TrimSpace(cfg.Server.Mode), "release")
	family := NewFamilyHandler(services.FamilyMember)
	if cfg != nil {
		family.reportProxies = reportProxyRanges(cfg.Server.TrustedProxies)
	}
	return &Handlers{
		NetWorth:     NewNetWorthHandler(services.NetWorth),
		Inventory:    NewInventoryHandler(services.Inventory),
		Debt:         NewDebtHandler(services.Debt),
		Auth:         NewAuthHandler(services.Auth, services.APIToken, services.Notification, rateLimiter, secureBrowserCookies),
		Account:      NewAccountHandler(services.Account),
		Category:     NewCategoryHandler(services.Category),
		Transaction:  NewTransactionHandler(services.Transaction),
		Import:       NewTransactionImportHandler(services.TransactionImport),
		Budget:       NewBudgetHandler(services.Budget),
		Reminder:     NewReminderHandler(services.Reminder),
		Statistics:   NewStatisticsHandler(services.Statistics),
		Template:     NewTemplateHandler(services.Template),
		Backup:       NewBackupHandler(services.Backup, backupScheduler),
		Notification: NewNotificationHandler(services.Notification),
		Lending:      NewLendingHandler(services.Lending),
		Export:       NewExportHandler(services.Export),
		System:       NewSystemHandler(services.System),
		Upload:       NewUploadHandler(services.Upload, services.APIToken, services.Auth),
		AccountLog:   NewAccountLogHandler(services.AccountLog),
		Tag:          NewTagHandler(services.Tag),
		APIToken:     NewAPITokenHandler(services.APIToken),
		Setup:        NewSetupHandler(services.Auth, cfg.Database, cfg.Setup),
		Family:       family,
		AI:           NewAIHandler(services.AIProvider, services.AIReport, services.AIReportSchedule),
		Health:       NewHealthHandler(services.Health),
		setupToken:   cfg.Setup.Token,
	}
}

func SetupRoutes(r *gin.Engine, h *Handlers, authService *service.AuthService, apiTokenService *service.APITokenService) {
	api := r.Group("/api/v1")
	SetupRoutesWithGroup(api, h, authService, apiTokenService)
}

func SetupRoutesWithGroup(api *gin.RouterGroup, h *Handlers, authService *service.AuthService, apiTokenService *service.APITokenService) {
	setupAccess := middleware.RequireSetupAccess(authService, h.setupToken)

	// Public routes
	auth := api.Group("/auth")
	{
		auth.GET("/status", h.Auth.Status)
		auth.POST("/init", setupAccess, h.Auth.Init)
		auth.POST("/login", h.Auth.Login)
		auth.POST("/refresh", h.Auth.Refresh)
		// Browser logout authenticates its refresh cookie with Origin/CSRF,
		// so an expired access token cannot prevent revocation. Native callers
		// retain the existing JWT/API-token authentication and logout contract.
		auth.POST("/logout", func(c *gin.Context) {
			if !h.Auth.usesBrowserCookie(c) {
				middleware.AuthWithAPIToken(authService.GetJWTManager(), apiTokenService)(c)
				return
			}
			c.Next()
		}, middleware.EnforceAPITokenScopes(), h.Auth.Logout)
		auth.POST("/verify-token", h.Auth.VerifyAPIToken) // API Token 验证（App 端使用）
	}

	api.GET("/health", h.Health.Check)
	// A one-time pass can only retrieve its single, pre-approved report.
	// The ledger API never accepts it as a login credential.
	api.POST("/family/shared-report", h.Family.ReadSharedReport)
	reportPass := api.Group("/family/members/:id/report-pass", middleware.Auth(authService.GetJWTManager()))
	reportPass.POST("", h.Family.IssueReportPass)
	reportPass.DELETE("", h.Family.RevokeReportPass)

	setup := api.Group("/setup")
	{
		setup.GET("/status", h.Setup.Status)
		setup.POST("/test-database", setupAccess, h.Setup.TestDatabase)
		setup.POST("/apply", setupAccess, h.Setup.Apply)
	}

	// Protected routes - 支持 JWT 和 API Token
	protected := api.Group("")
	protected.Use(middleware.AuthWithAPIToken(authService.GetJWTManager(), apiTokenService))
	protected.Use(middleware.EnforceAPITokenScopes())
	if h.Inventory != nil {
		h.Inventory.RegisterRoutes(protected.Group("/inventory"))
	}
	if h.Debt != nil {
		h.Debt.RegisterRoutes(protected.Group("/debt"))
	}
	if h.NetWorth != nil {
		netWorth := protected.Group("/net-worth")
		netWorth.GET("", h.NetWorth.Current)
		netWorth.POST("/decisions", h.NetWorth.Decide)
	}
	{
		// Auth
		protected.POST("/auth/change-password", h.Auth.ChangePassword)
		protected.GET("/auth/profile", h.Auth.GetProfile)
		protected.PUT("/auth/profile", h.Auth.UpdateProfile)
		protected.PUT("/auth/home-preset", h.Auth.UpdateHomePreset)

		// Accounts
		accounts := protected.Group("/accounts")
		{
			accounts.GET("", h.Account.List)
			accounts.POST("", h.Account.Create)
			accounts.GET("/:id", h.Account.GetByID)
			accounts.PUT("/:id", h.Account.Update)
			accounts.PATCH("/:id", h.Account.Update)
			accounts.DELETE("/:id", h.Account.Delete)
			accounts.PATCH("/:id/archive", h.Account.Archive)
			accounts.PUT("/sort", h.Account.UpdateSortOrder)
			accounts.POST("/:id/adjustments", h.Account.AdjustBalance)
		}

		// Categories
		categories := protected.Group("/categories")
		{
			categories.GET("", h.Category.List)
			categories.POST("", h.Category.Create)
			categories.GET("/:id", h.Category.GetByID)
			categories.PUT("/:id", h.Category.Update)
			categories.DELETE("/:id", h.Category.Delete)
		}

		// Transactions
		transactions := protected.Group("/transactions")
		{
			transactions.GET("", h.Transaction.List)
			transactions.POST("", h.Transaction.Create)
			transactions.GET("/:id", h.Transaction.GetByID)
			transactions.PUT("/:id", h.Transaction.Update)
			transactions.PATCH("/:id/attachments", h.Transaction.UpdateAttachments)
			transactions.DELETE("/:id", h.Transaction.Delete)
			transactions.POST("/batch-delete", h.Transaction.BatchDelete)
			transactions.POST("/batch-update", h.Transaction.BatchUpdate)
		}

		protected.GET("/recurring", h.Transaction.ListRecurring)
		protected.POST("/recurring", h.Transaction.CreateRecurring)
		protected.POST("/recurring/:id/act", h.Transaction.ActRecurring)

		transactionImports := protected.Group("/imports/transactions")
		{
			transactionImports.GET("", h.Import.List)
			transactionImports.POST("/preview", h.Import.Preview)
			transactionImports.GET("/recent", h.Import.Recent)
			transactionImports.GET("/:id", h.Import.Get)
			transactionImports.POST("/:id/validate", h.Import.Validate)
			transactionImports.GET("/:id/reconciliation", h.Import.Reconciliation)
			transactionImports.POST("/:id/reconciliation", h.Import.CommitReconciliation)
			transactionImports.POST("/:id/commit", h.Import.Commit)
			transactionImports.POST("/:id/rollback", h.Import.Rollback)
		}

		// Budgets
		budgets := protected.Group("/budgets")
		{
			budgets.GET("", h.Budget.List)
			budgets.GET("/summary", h.Budget.GetSummary)
			budgets.POST("/revisions", h.Budget.SetRevision)
			budgets.POST("/total", h.Budget.SetTotal)
			budgets.POST("/category", h.Budget.SetCategory)
			budgets.DELETE("/:id", h.Budget.Delete)
		}

		// Debt summary (using reminder-based tracking)
		protected.GET("/debt/summary", h.Reminder.GetDebtSummary)
		reminders := protected.Group("/reminders")
		{
			reminders.GET("", h.Reminder.List)
			reminders.POST("", h.Reminder.Create)
			reminders.GET("/:id", h.Reminder.GetByID)
			reminders.PUT("/:id", h.Reminder.Update)
			reminders.PATCH("/:id", h.Reminder.Update)
			reminders.DELETE("/:id", h.Reminder.Delete)
			reminders.PATCH("/:id/toggle", h.Reminder.Toggle)
			reminders.POST("/:id/payment", h.Reminder.RecordPayment)
		}

		// Statistics
		statistics := protected.Group("/statistics")
		{
			statistics.GET("/overview", h.Statistics.Overview)
			statistics.GET("/categories", h.Statistics.Categories)
			statistics.GET("/trend", h.Statistics.Trend)
			statistics.GET("/asset-trend", h.Statistics.AssetTrend)
		}

		// Backup & Restore
		protected.GET("/backup", h.Backup.Create)
		protected.POST("/restore", h.Backup.Restore)
		protected.GET("/restore/:operationID", h.Backup.RestoreStatus)
		protected.POST("/restore/:operationID/cancel", h.Backup.CancelRestoreOperation)
		protected.GET("/backup/auto/settings", h.Backup.GetAutoBackupSettings)
		protected.PUT("/backup/auto/settings", h.Backup.UpdateAutoBackupSettings)
		protected.POST("/backup/auto/trigger", h.Backup.TriggerAutoBackup)
		protected.GET("/backup/auto/list", h.Backup.ListAutoBackups)

		// Templates
		templates := protected.Group("/templates")
		{
			templates.GET("", h.Template.List)
			templates.POST("", h.Template.Create)
			templates.DELETE("/:id", h.Template.Delete)
			templates.POST("/:id/apply", h.Template.Apply)
		}

		// Notifications
		notifications := protected.Group("/notifications")
		{
			notifications.GET("/settings", h.Notification.Get)
			notifications.PUT("/settings", h.Notification.Update)
			notifications.POST("/test/wecom", h.Notification.TestWecom)
			notifications.POST("/test/dingtalk", h.Notification.TestDingtalk)
			notifications.POST("/test/email", h.Notification.TestEmail)
			notifications.POST("/test/webhook", h.Notification.TestWebhook)
		}

		// Lendings
		lendings := protected.Group("/lendings")
		{
			lendings.GET("", h.Lending.List)
			lendings.POST("", h.Lending.Create)
			lendings.GET("/summary", h.Lending.GetSummary)
			lendings.GET("/:id", h.Lending.GetByID)
			lendings.PUT("/:id", h.Lending.Update)
			lendings.PATCH("/:id", h.Lending.Update)
			lendings.DELETE("/:id", h.Lending.Delete)
			lendings.POST("/:id/repay", h.Lending.RecordRepayment)
			lendings.GET("/:id/records", h.Lending.GetRecords)
		}

		// Export & Reports
		export := protected.Group("/export")
		{
			export.GET("/transactions/csv", h.Export.ExportCSV)
			export.GET("/report/yearly", h.Export.GetYearlyReport)
			export.GET("/years", h.Export.GetAvailableYears)
		}

		// System Settings
		system := protected.Group("/system")
		{
			system.GET("/entry-path", h.System.GetEntryPath)
			system.PUT("/entry-path", h.System.SetEntryPath)
			system.POST("/entry-path/generate", h.System.GenerateEntryPath)
			system.DELETE("/entry-path", h.System.DisableEntryPath)
		}

		// File Upload
		upload := protected.Group("/upload")
		{
			upload.POST("", h.Upload.Upload)
			upload.POST("/avatar", h.Upload.UploadAvatar)
			upload.DELETE("", h.Upload.Delete)
			upload.GET("/list", h.Upload.List)
			upload.GET("/download", h.Upload.Download)
		}

		// Account Logs
		accountLogs := protected.Group("/account-logs")
		{
			accountLogs.GET("", h.AccountLog.GetAll)
			accountLogs.GET("/account/:id", h.AccountLog.GetByAccountID)
		}

		// Tags
		tags := protected.Group("/tags")
		{
			tags.GET("", h.Tag.List)
			tags.POST("", h.Tag.Create)
			tags.GET("/:id", h.Tag.GetByID)
			tags.PUT("/:id", h.Tag.Update)
			tags.DELETE("/:id", h.Tag.Delete)
		}

		// API Tokens
		apiTokens := protected.Group("/api-tokens")
		{
			apiTokens.GET("", h.APIToken.List)
			apiTokens.POST("", h.APIToken.Create)
			apiTokens.DELETE("/:id", h.APIToken.Delete)
		}

		// Family members
		family := protected.Group("/family")
		{
			family.GET("/summary", h.Family.Summary)
			family.GET("/statistics", h.Family.Statistics)
			members := family.Group("/members")
			{
				members.GET("", h.Family.ListMembers)
				members.POST("", h.Family.CreateMember)
				members.PUT("/:id", h.Family.UpdateMember)
				members.DELETE("/:id", h.Family.DeleteMember)
			}
		}

		// AI providers and reports
		ai := protected.Group("/ai")
		{
			ai.POST("/quick-entry/probe", h.AI.ProbeQuickEntry)
			ai.POST("/inventory/recognize", h.AI.RecognizeInventory)
			ai.POST("/quick-entry/recognize", h.AI.RecognizeQuickEntry)
			ai.POST("/quick-entry/merchant", h.AI.SetMerchantPreference)
			ai.GET("/schedule/settings", h.AI.GetReportScheduleSettings)
			ai.PUT("/schedule/settings", h.AI.UpdateReportScheduleSettings)
			ai.POST("/schedule/trigger", h.AI.TriggerReportSchedule)

			ai.GET("/reports", h.AI.ListReports)
			ai.POST("/reports/generate", h.AI.GenerateReport)
			ai.GET("/reports/:id", h.AI.GetReport)
			ai.DELETE("/reports/:id", h.AI.DeleteReport)

			providers := ai.Group("/providers")
			{
				providers.GET("", h.AI.ListProviders)
				providers.GET("/presets", h.AI.ListProviderPresets)
				providers.POST("", h.AI.CreateProvider)
				providers.PUT("/:id", h.AI.UpdateProvider)
				providers.DELETE("/:id", h.AI.DeleteProvider)
				providers.POST("/:id/test", h.AI.TestProvider)
			}
		}
	}
}
