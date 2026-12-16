package model

import (
	"time"

	"github.com/sky/personal-ledger/internal/money"
	"gorm.io/gorm"
)

type User struct {
	ID             uint           `gorm:"primaryKey" json:"id"`
	Username       string         `gorm:"size:50;uniqueIndex;not null" json:"username"`
	PasswordHash   string         `gorm:"size:255;not null" json:"-"`
	Nickname       string         `gorm:"size:50" json:"nickname"`
	Email          string         `gorm:"size:100" json:"email"`
	Avatar         string         `gorm:"size:255" json:"avatar"`
	Bio            string         `gorm:"size:200" json:"bio"`
	HomePreset     string         `gorm:"size:16;not null;default:overview;check:chk_users_home_preset,home_preset IN ('overview','budget','transactions')" json:"home_preset"`
	CreatedAt      time.Time      `json:"created_at"`
	UpdatedAt      time.Time      `json:"updated_at"`
	LastLoginAt    *time.Time     `json:"last_login_at"`
	LoginFailCount int            `gorm:"default:0" json:"-"`
	LockedUntil    *time.Time     `json:"-"`
	DeletedAt      gorm.DeletedAt `gorm:"index" json:"-"`
}

type Account struct {
	DebtTrackingMode string         `gorm:"size:16;not null;default:legacy" json:"debt_tracking_mode"`
	UnplannedDebt    money.Amount   `gorm:"column:unplanned_debt_cents;not null;default:0" json:"unplanned_debt"`
	UnappliedPayment money.Amount   `gorm:"column:unapplied_payment_cents;not null;default:0" json:"unapplied_payment"`
	DebtUnclassified money.Amount   `gorm:"column:debt_unclassified_cents;not null;default:0" json:"debt_unclassified"`
	ID               string         `gorm:"primaryKey;size:36" json:"id"`
	UserID           uint           `gorm:"not null;index;index:idx_accounts_user_archived_sort,priority:1" json:"user_id"`
	Name             string         `gorm:"size:100;not null" json:"name"`
	Type             string         `gorm:"size:20;not null" json:"type"`
	Icon             string         `gorm:"size:100" json:"icon"`
	Color            string         `gorm:"size:20" json:"color"`
	InitialBalance   money.Amount   `gorm:"column:initial_balance_cents;not null;default:0" json:"initial_balance"`
	CurrentBalance   money.Amount   `gorm:"column:current_balance_cents;not null;default:0" json:"current_balance"`
	PaymentDay       *int           `json:"payment_day"`
	BillingDay       *int           `json:"billing_day"`
	CreditLimit      *money.Amount  `gorm:"column:credit_limit_cents" json:"credit_limit"`
	InterestRate     *float64       `gorm:"type:decimal(5,2)" json:"interest_rate"`
	TotalPaid        money.Amount   `gorm:"column:total_paid_cents;not null;default:0" json:"total_paid"`
	StartDate        *time.Time     `json:"start_date"`
	TargetDate       *time.Time     `json:"target_date"`
	PaidOffAt        *time.Time     `json:"paid_off_at"`
	Remark           string         `gorm:"type:text" json:"remark"`
	IsArchived       bool           `gorm:"default:false;index:idx_accounts_user_archived_sort,priority:2" json:"is_archived"`
	SortOrder        int            `gorm:"default:0;index:idx_accounts_user_archived_sort,priority:3" json:"sort_order"`
	CreatedAt        time.Time      `json:"created_at"`
	UpdatedAt        time.Time      `json:"updated_at"`
	DeletedAt        gorm.DeletedAt `gorm:"index" json:"-"`
}

type Category struct {
	ID        string         `gorm:"primaryKey;size:36" json:"id"`
	UserID    uint           `gorm:"not null;index;index:idx_categories_user_type_sort,priority:1" json:"user_id"`
	Name      string         `gorm:"size:100;not null" json:"name"`
	Type      string         `gorm:"size:20;not null;index:idx_categories_user_type_sort,priority:2" json:"type"` // income / expense
	Icon      string         `gorm:"size:50" json:"icon"`
	Color     string         `gorm:"size:20" json:"color"`
	IsSystem  bool           `gorm:"default:false" json:"is_system"`
	SortOrder int            `gorm:"default:0;index:idx_categories_user_type_sort,priority:3" json:"sort_order"`
	CreatedAt time.Time      `json:"created_at"`
	UpdatedAt time.Time      `json:"updated_at"`
	DeletedAt gorm.DeletedAt `gorm:"index" json:"-"`
}

type Transaction struct {
	DebtOperationID       *string       `gorm:"size:36;index" json:"debt_operation_id,omitempty"`
	ID                    string        `gorm:"primaryKey;size:36" json:"id"`
	UserID                uint          `gorm:"not null;index;uniqueIndex:idx_transactions_user_import_fingerprint,priority:1;index:idx_transactions_user_date,priority:1;index:idx_transactions_user_type_date,priority:1" json:"user_id"`
	AccountID             string        `gorm:"size:36;not null;index" json:"account_id"`
	CategoryID            *string       `gorm:"size:36;index" json:"category_id"`
	Type                  string        `gorm:"size:20;not null;index:idx_transactions_user_type_date,priority:2" json:"type"` // income / expense / transfer
	Amount                money.Amount  `gorm:"column:amount_cents;not null" json:"amount"`
	PrincipalAmount       money.Amount  `gorm:"column:principal_amount_cents;not null;default:0" json:"principal_amount,omitempty"`
	InterestAmount        money.Amount  `gorm:"column:interest_amount_cents;not null;default:0" json:"interest_amount,omitempty"`
	SpendingPolicyVersion int           `gorm:"not null;default:0" json:"spending_policy_version,omitempty"`
	SpendingAmount        *money.Amount `gorm:"column:spending_amount_cents" json:"spending_amount,omitempty"`
	PrincipalSpendingMode string        `gorm:"size:30" json:"principal_spending_mode,omitempty"`
	InterestSpendingMode  string        `gorm:"size:30" json:"interest_spending_mode,omitempty"`
	TransactionDate       time.Time     `gorm:"not null;index;index:idx_transactions_user_date,priority:2;index:idx_transactions_user_type_date,priority:3" json:"transaction_date"`
	Remark                string        `gorm:"type:text" json:"remark"`
	Images                string        `gorm:"type:text" json:"images"` // JSON array
	Tags                  string        `gorm:"type:text" json:"tags"`   // JSON array of tag names
	ToAccountID           *string       `gorm:"size:36" json:"to_account_id"`
	MemberID              *string       `gorm:"size:36;index" json:"member_id,omitempty"`
	PaidByMemberID        *string       `gorm:"size:36;index" json:"paid_by_member_id,omitempty"`
	Source                string        `gorm:"size:50;default:manual" json:"source"`
	ImportFingerprint     *string       `gorm:"size:64;uniqueIndex:idx_transactions_user_import_fingerprint,priority:2" json:"-"`
	ReminderID            *string       `gorm:"size:36;index" json:"reminder_id,omitempty"`
	LendingID             *string       `gorm:"size:36;index" json:"lending_id,omitempty"`
	// RecurringID is reserved for a future full recurring transaction workflow.
	RecurringID *string        `gorm:"size:36;index" json:"recurring_id,omitempty"`
	CreatedAt   time.Time      `json:"created_at"`
	UpdatedAt   time.Time      `json:"updated_at"`
	DeletedAt   gorm.DeletedAt `gorm:"index" json:"-"`

	Account   *Account  `gorm:"foreignKey:AccountID" json:"account,omitempty"`
	ToAccount *Account  `gorm:"foreignKey:ToAccountID" json:"to_account,omitempty"`
	Category  *Category `gorm:"foreignKey:CategoryID" json:"category,omitempty"`
}

type Budget struct {
	ID             string         `gorm:"primaryKey;size:36" json:"id"`
	UserID         uint           `gorm:"not null;index;index:idx_budgets_user_scope,priority:1" json:"user_id"`
	CategoryID     *string        `gorm:"size:36;index;index:idx_budgets_user_scope,priority:2" json:"category_id"` // nil = total budget
	MemberID       *string        `gorm:"size:36;index;index:idx_budgets_user_scope,priority:3" json:"member_id,omitempty"`
	Amount         money.Amount   `gorm:"column:amount_cents;not null" json:"amount"`
	Period         string         `gorm:"size:20;default:monthly" json:"period"`
	AlertThreshold int            `gorm:"default:80" json:"alert_threshold"`
	IsActive       bool           `gorm:"default:true" json:"is_active"`
	CreatedAt      time.Time      `json:"created_at"`
	UpdatedAt      time.Time      `json:"updated_at"`
	DeletedAt      gorm.DeletedAt `gorm:"index" json:"-"`

	Category *Category     `gorm:"foreignKey:CategoryID" json:"category,omitempty"`
	Member   *FamilyMember `gorm:"foreignKey:MemberID" json:"member,omitempty"`
}

type Reminder struct {
	ID                    string         `gorm:"primaryKey;size:36" json:"id"`
	UserID                uint           `gorm:"not null;index;index:idx_reminders_user_account,priority:1" json:"user_id"`
	Name                  string         `gorm:"size:100" json:"name"`
	AccountID             *string        `gorm:"size:36;index:idx_reminders_user_account,priority:2" json:"account_id"`
	LoanType              string         `gorm:"size:30;default:other" json:"loan_type"`
	PaymentDay            int            `gorm:"not null" json:"payment_day"`
	BillingDay            *int           `json:"billing_day"`
	AdvanceDays           int            `gorm:"default:3" json:"advance_days"`
	Amount                *money.Amount  `gorm:"column:amount_cents" json:"amount"`
	Principal             *money.Amount  `gorm:"column:principal_cents" json:"principal"`
	CurrentBalance        *money.Amount  `gorm:"column:current_balance_cents" json:"current_balance"`
	InterestRate          *float64       `gorm:"type:decimal(5,2)" json:"interest_rate"`
	TotalInterest         *money.Amount  `gorm:"column:total_interest_cents" json:"total_interest"`
	TotalPaid             money.Amount   `gorm:"column:total_paid_cents;not null;default:0" json:"total_paid"`
	InterestPaid          money.Amount   `gorm:"column:interest_paid_cents;not null;default:0" json:"interest_paid"`
	PrincipalSpendingMode string         `gorm:"size:30" json:"principal_spending_mode,omitempty"`
	StartDate             *time.Time     `json:"start_date"`
	TargetDate            *time.Time     `json:"target_date"`
	PaidOffAt             *time.Time     `json:"paid_off_at"`
	Color                 string         `gorm:"size:20" json:"color"`
	Remark                string         `gorm:"type:text" json:"remark"`
	IsEnabled             bool           `gorm:"default:true" json:"is_enabled"`
	LastNotifiedAt        *time.Time     `json:"last_notified_at"`
	Evidence              string         `gorm:"type:text" json:"evidence"` // JSON array of file paths
	CreatedAt             time.Time      `json:"created_at"`
	UpdatedAt             time.Time      `json:"updated_at"`
	DeletedAt             gorm.DeletedAt `gorm:"index" json:"-"`

	Account *Account `gorm:"foreignKey:AccountID" json:"account,omitempty"`
}

type RefreshToken struct {
	ID        string    `gorm:"primaryKey;size:36" json:"id"`
	UserID    uint      `gorm:"not null;index" json:"user_id"`
	Token     string    `gorm:"size:255;uniqueIndex;not null" json:"-"`
	ExpiresAt time.Time `gorm:"not null" json:"expires_at"`
	CreatedAt time.Time `json:"created_at"`
}

type QuickTemplate struct {
	ID         string         `gorm:"primaryKey;size:36" json:"id"`
	UserID     uint           `gorm:"not null;index" json:"user_id"`
	Name       string         `gorm:"size:100;not null" json:"name"`
	Type       string         `gorm:"size:20;not null" json:"type"`
	Amount     money.Amount   `gorm:"column:amount_cents;not null;default:0" json:"amount"`
	AccountID  string         `gorm:"size:36" json:"account_id"`
	CategoryID *string        `gorm:"size:36" json:"category_id"`
	Remark     string         `gorm:"type:text" json:"remark"`
	UsedCount  int            `gorm:"default:0" json:"used_count"`
	LastUsedAt *time.Time     `json:"last_used_at"`
	CreatedAt  time.Time      `json:"created_at"`
	UpdatedAt  time.Time      `json:"updated_at"`
	DeletedAt  gorm.DeletedAt `gorm:"index" json:"-"`
}

// SystemSetting stores system-wide settings like security entry path
type SystemSetting struct {
	ID        uint      `gorm:"primaryKey" json:"id"`
	Key       string    `gorm:"size:50;uniqueIndex;not null" json:"key"`
	Value     string    `gorm:"type:text" json:"value"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

type NotificationSetting struct {
	ID      uint `gorm:"primaryKey" json:"id"`
	UserID  uint `gorm:"uniqueIndex;not null" json:"user_id"`
	Enabled bool `gorm:"default:false" json:"enabled"`

	// 企业微信
	WecomEnabled bool   `gorm:"default:false" json:"wecom_enabled"`
	WecomWebhook string `gorm:"type:text" json:"-"`

	// 钉钉
	DingtalkEnabled bool   `gorm:"default:false" json:"dingtalk_enabled"`
	DingtalkWebhook string `gorm:"type:text" json:"-"`
	DingtalkSecret  string `gorm:"type:text" json:"-"`

	// 邮箱
	EmailEnabled bool   `gorm:"default:false" json:"email_enabled"`
	SmtpHost     string `gorm:"size:100" json:"smtp_host"`
	SmtpPort     int    `gorm:"default:587" json:"smtp_port"`
	SmtpUser     string `gorm:"size:100" json:"smtp_user"`
	SmtpPassword string `gorm:"type:text" json:"-"`
	SmtpFrom     string `gorm:"size:100" json:"smtp_from"`
	EmailTo      string `gorm:"size:200" json:"email_to"`

	// 自定义Webhook
	WebhookEnabled bool   `gorm:"default:false" json:"webhook_enabled"`
	WebhookURL     string `gorm:"type:text" json:"-"`
	WebhookSecret  string `gorm:"type:text" json:"-"`

	// 通知选项
	NotifyPaymentDue      bool `gorm:"default:true" json:"notify_payment_due"`
	NotifyBudgetAlert     bool `gorm:"default:true" json:"notify_budget_alert"`
	NotifyInventoryExpiry bool `gorm:"not null;default:true" json:"notify_inventory_expiry"`
	NotifyLendingDue      bool `gorm:"default:true" json:"notify_lending_due"`
	NotifyLogin           bool `gorm:"default:true" json:"notify_login"`
	NotifyAnnualReport    bool `gorm:"default:true" json:"notify_annual_report"`
	AdvanceDays           int  `gorm:"default:3" json:"advance_days"`

	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

type Lending struct {
	ID             string         `gorm:"primaryKey;size:36" json:"id"`
	UserID         uint           `gorm:"not null;index" json:"user_id"`
	Type           string         `gorm:"size:20;not null;index" json:"type"`
	ContactName    string         `gorm:"size:100;not null" json:"contact_name"`
	ContactPhone   string         `gorm:"size:50" json:"contact_phone"`
	ContactRemark  string         `gorm:"type:text" json:"contact_remark"`
	Principal      money.Amount   `gorm:"column:principal_cents;not null" json:"principal"`
	InterestRate   *float64       `gorm:"type:decimal(5,2)" json:"interest_rate"`
	CurrentBalance money.Amount   `gorm:"column:current_balance_cents;not null" json:"current_balance"`
	TotalRepaid    money.Amount   `gorm:"column:total_repaid_cents;not null;default:0" json:"total_repaid"`
	LendDate       time.Time      `gorm:"not null;index" json:"lend_date"`
	DueDate        *time.Time     `json:"due_date"`
	SettledAt      *time.Time     `json:"settled_at"`
	AccountID      *string        `gorm:"size:36" json:"account_id"`
	Remark         string         `gorm:"type:text" json:"remark"`
	Evidence       string         `gorm:"type:text" json:"evidence"`
	IsSettled      bool           `gorm:"default:false;index" json:"is_settled"`
	CreatedAt      time.Time      `json:"created_at"`
	UpdatedAt      time.Time      `json:"updated_at"`
	DeletedAt      gorm.DeletedAt `gorm:"index" json:"-"`

	Account *Account `gorm:"foreignKey:AccountID" json:"account,omitempty"`
}

type LendingRecord struct {
	ID            string         `gorm:"primaryKey;size:36" json:"id"`
	LendingID     string         `gorm:"size:36;not null;index" json:"lending_id"`
	UserID        uint           `gorm:"not null;index" json:"user_id"`
	Type          string         `gorm:"size:20;not null" json:"type"`
	Amount        money.Amount   `gorm:"column:amount_cents;not null" json:"amount"`
	RecordDate    time.Time      `gorm:"not null;index" json:"record_date"`
	AccountID     *string        `gorm:"size:36" json:"account_id"`
	TransactionID *string        `gorm:"size:36" json:"transaction_id"`
	Remark        string         `gorm:"type:text" json:"remark"`
	Evidence      string         `gorm:"type:text" json:"evidence"`
	CreatedAt     time.Time      `json:"created_at"`
	UpdatedAt     time.Time      `json:"updated_at"`
	DeletedAt     gorm.DeletedAt `gorm:"index" json:"-"`

	Lending     *Lending     `gorm:"foreignKey:LendingID" json:"lending,omitempty"`
	Account     *Account     `gorm:"foreignKey:AccountID" json:"account,omitempty"`
	Transaction *Transaction `gorm:"foreignKey:TransactionID" json:"transaction,omitempty"`
}

// NotificationLog stores sent notification history
type NotificationLog struct {
	ID        string    `gorm:"primaryKey;size:36" json:"id"`
	UserID    uint      `gorm:"not null;index" json:"user_id"`
	Type      string    `gorm:"size:50;not null;index" json:"type"` // payment_due, lending_due, login, annual_report, budget_alert
	Title     string    `gorm:"size:200" json:"title"`
	Content   string    `gorm:"type:text" json:"content"`
	Channel   string    `gorm:"size:50" json:"channel"`             // wecom, dingtalk, email, webhook
	Status    string    `gorm:"size:20;default:sent" json:"status"` // sent, failed
	Error     string    `gorm:"type:text" json:"error"`
	CreatedAt time.Time `gorm:"index" json:"created_at"`
}

// AccountLog stores account balance change history
type AccountLog struct {
	DebtOperationID    *string      `gorm:"size:36;index" json:"debt_operation_id,omitempty"`
	DebtEffectRole     string       `gorm:"size:20" json:"debt_effect_role,omitempty"`
	UnplannedDebtDelta money.Amount `gorm:"column:unplanned_debt_delta_cents;not null" json:"unplanned_debt_delta,omitempty"`
	UnappliedDelta     money.Amount `gorm:"column:unapplied_delta_cents;not null" json:"unapplied_delta,omitempty"`
	PrincipalPaidDelta money.Amount `gorm:"column:principal_paid_delta_cents;not null" json:"principal_paid_delta,omitempty"`
	UnclassifiedDelta  money.Amount `gorm:"column:unclassified_delta_cents;not null" json:"unclassified_delta,omitempty"`
	ID                 string       `gorm:"primaryKey;size:36" json:"id"`
	UserID             uint         `gorm:"not null;index;index:idx_account_logs_user_account_created,priority:1" json:"user_id"`
	AccountID          string       `gorm:"size:36;not null;index;index:idx_account_logs_user_account_created,priority:2" json:"account_id"`
	Type               string       `gorm:"size:30;not null;index" json:"type"` // income, expense, transfer_in, transfer_out, rollback, adjustment
	Amount             money.Amount `gorm:"column:amount_cents;not null" json:"amount"`
	BalanceBefore      money.Amount `gorm:"column:balance_before_cents;not null" json:"balance_before"`
	BalanceAfter       money.Amount `gorm:"column:balance_after_cents;not null" json:"balance_after"`
	TransactionID      *string      `gorm:"size:36;index" json:"transaction_id,omitempty"`
	ReminderID         *string      `gorm:"size:36;index" json:"reminder_id,omitempty"`
	LendingID          *string      `gorm:"size:36;index" json:"lending_id,omitempty"`
	Remark             string       `gorm:"size:500" json:"remark"`
	CreatedAt          time.Time    `gorm:"index;index:idx_account_logs_user_account_created,priority:3" json:"created_at"`

	Account *Account `gorm:"foreignKey:AccountID" json:"account,omitempty"`
}

// Tag for categorizing transactions with custom labels
type Tag struct {
	ID        string         `gorm:"primaryKey;size:36" json:"id"`
	UserID    uint           `gorm:"not null;index" json:"user_id"`
	Name      string         `gorm:"size:50;not null" json:"name"`
	Color     string         `gorm:"size:20" json:"color"`
	Icon      string         `gorm:"size:50" json:"icon"`
	IsSystem  bool           `gorm:"default:false" json:"is_system"`
	UsedCount int            `gorm:"default:0" json:"used_count"`
	CreatedAt time.Time      `json:"created_at"`
	UpdatedAt time.Time      `json:"updated_at"`
	DeletedAt gorm.DeletedAt `gorm:"index" json:"-"`
}

// RecurringTransaction for automatic periodic transactions
type RecurringTransaction struct {
	ID             string         `gorm:"primaryKey;size:36" json:"id"`
	UserID         uint           `gorm:"not null;index" json:"user_id"`
	Name           string         `gorm:"size:100;not null" json:"name"`
	Type           string         `gorm:"size:20;not null" json:"type"` // income / expense
	Amount         money.Amount   `gorm:"column:amount_cents;not null" json:"amount"`
	AccountID      string         `gorm:"size:36;not null" json:"account_id"`
	CategoryID     *string        `gorm:"size:36" json:"category_id"`
	Tags           string         `gorm:"type:text" json:"tags"` // JSON array
	Remark         string         `gorm:"type:text" json:"remark"`
	Frequency      string         `gorm:"size:20;not null" json:"frequency"` // daily/weekly/monthly/yearly
	DayOfWeek      *int           `json:"day_of_week"`                       // 0-6 for weekly
	DayOfMonth     *int           `json:"day_of_month"`                      // 1-31 for monthly
	MonthOfYear    *int           `json:"month_of_year"`                     // 1-12 for yearly
	StartDate      time.Time      `gorm:"not null" json:"start_date"`
	EndDate        *time.Time     `json:"end_date"`
	LastExecutedAt *time.Time     `json:"last_executed_at"`
	NextExecuteAt  *time.Time     `gorm:"index" json:"next_execute_at"`
	IsActive       bool           `gorm:"default:true" json:"is_active"`
	CreatedAt      time.Time      `json:"created_at"`
	UpdatedAt      time.Time      `json:"updated_at"`
	DeletedAt      gorm.DeletedAt `gorm:"index" json:"-"`

	Account  *Account  `gorm:"foreignKey:AccountID" json:"account,omitempty"`
	Category *Category `gorm:"foreignKey:CategoryID" json:"category,omitempty"`
}
