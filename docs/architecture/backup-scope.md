# Backup Scope

## Full backup contract (v2.8 / v2.9 / v2.10 / v2.11)

CreateBackup emits FullBackupData version 2.8, or 2.9 when completed account-creation,
template-application or lending-creation claims exist. When a transaction has spending-policy
facts or a reminder has an explicit principal-spending default, it emits 2.10 instead, including
when those facts belong only to soft-deleted rows. Budget revision or net worth decision facts
require 2.11. Version selection finishes after debt, inventory, import and new fact capture so
those collections cannot downgrade the resulting envelope.
New exports use an explicit backup codec, independent
of the business API model JSON. It contains the authenticated user's
ledger data:

- profile display fields: nickname, email, avatar, and bio
- accounts, categories, transactions, budgets, reminders, lendings and lending records
- quick templates, tags, family members, AI report history and account/notification logs
- optional `repayment_requests` holding completed reminder/lending idempotency claims
- notification preferences represented by the credential-free portable DTO
- an explicit attachments value describing whether file data is included
- complete budget revision and net worth decision histories when either exists (2.11)

Version 2.9 adds `account_create`, `template_apply` and `lending_create` to `repayment_requests`.
Their target IDs refer to accounts, transactions and lendings respectively, including soft-deleted targets. Claim ownership
is rebound during restore, while key/payload hashes and target IDs remain unchanged. Replaying the
same creation request returns the restored target instead of creating another financial effect;
replaying a deleted target is rejected instead of reviving it.

A 2.9 envelope must explicitly contain an array of `repayment_requests`, including at least one of
these creation claims. Missing, null or empty claim collections are rejected before replacement.
Duplicate operation/key scopes pointing to different targets are also rejected. This validates
structural completeness, not authenticity against a deliberately rewritten backup. Do not edit
or downgrade backup version labels. 2.9 retains 2.8 import fingerprints and the existing inventory,
debt and attachment semantics; it adds no database schema migration. Older versions remain readable,
but older application builds cannot restore 2.9 files.

Version 2.10 preserves the new reminder-payment spending policy through explicit transaction and
reminder DTOs. Every transaction, including legacy rows and tombstones, explicitly contains:

- `spending_policy_version`: 0 for legacy or 1 for the new payment policy;
- `spending_amount`: null for legacy, or an exact nonnegative decimal contribution for version 1;
  zero is a recorded zero contribution and must not be omitted or converted to null;
- `principal_spending_mode`: `repayment` or `on_payment` for version 1, empty for legacy;
- `interest_spending_mode`: `new_expense` or `already_recorded` for version 1, empty for legacy.

Every reminder explicitly contains its `principal_spending_mode`; empty retains an unconfirmed
legacy default. Saving a nonempty reminder default requires 2.10 even before any new payment exists.
For version 1 transactions, restore verifies the reminder-expense origin, payment account,
nonnegative exact-cent amounts, principal-plus-interest equality, valid resolved modes and the stored
contribution formula. It rejects managed-debt origins and unknown policy versions. The actual
transaction amount, principal, interest, dates, categories, members, balances and rollback logs retain
their original meanings. Export and restore never derive a new policy or recompute historical rows.

2.10 retains 2.8 import fingerprints, optional complete inventory snapshots, inventory deletion
evidence, managed-debt collections, attachments, tombstones and every 2.9 creation claim. It requires
an explicit `repayment_requests` array and a nonnegative integer `repayment_request_count` equal to
its length; zero requests are represented by `[]` and count 0. Missing/null arrays and missing or
inconsistent counts fail before replacement. The count detects structural loss of claims, not
authenticity against a deliberately rewritten file. Existing claim validation still rejects malformed
hashes, duplicate scopes, missing targets and mixed ownership. Cross-user restore rebinds the owner
while preserving key/payload hashes and all business IDs, including payment `AccountID` references.
Same-key replay therefore uses the original request payload, before resolving a reminder's current
default; changing that payload remains a conflict.

Versions 2.1-2.9 cannot contain any new spending-policy field, even an explicit zero, empty string or
null. Noncanonical aliases and duplicate spending-policy keys are rejected. Export also rejects
relabelling data with new spending facts as an older version; unknown backup versions are rejected
for both encoding and decoding. Genuine old backups retain version 0 and null contribution without
backfilling. Upgrade an older application before restoring 2.10 rather than editing the version label.
Restoring 2.10 requires the new application and spending-policy schema migration 15. Once that schema
is installed, the schema guard rejects an older schema-14 binary; recovery uses a forward fix rather
than simply replacing the executable with the old build.

Version 2.8 preserves each transaction's original `import_fingerprint` (including soft-deleted
transactions). It is either the original 64-character lowercase SHA-256 value or explicit null;
missing fields, malformed values and duplicate fingerprints in the restored owner are rejected.
No fingerprint is inferred from amounts, descriptions or the new owner. This retains the existing
importer's same-file/same-row duplicate detection, not semantic deduplication of edited files.
2.8 re-exports of old data may still contain null fingerprints; the UI warns about that gap.

Versions 2.1–2.7 remain readable but do not promise import deduplication preservation. Old-format
files that happen to include an unrecognized fingerprint are still treated as old backups. The
restore UI warns before submission and the server returns warnings with the final result. No
historical fingerprints or balances are automatically reconstructed. Older applications reject
2.8: upgrade before restoring a new backup rather than relabelling its version.

2.8 includes the debt collections added in 2.5. Inventory fields (2.6/2.7) remain a complete optional
group: omission preserves target inventory, whereas an explicit empty snapshot replaces it. Existing
inventory category-deletion evidence remains valid. These are unchanged inventory restore semantics.

## Budget and net worth facts (v2.11)

Version 2.11 adds two explicit, authoritative arrays, `budget_revisions` and
`net_worth_decisions`. Both must be present, including an empty array for a collection with no
facts. Missing or null collections are rejected. Either nonempty collection selects 2.11;
exports without either retain their existing 2.8/2.9/2.10 selection. Version 2.11 inherits every
2.10 spending, repayment claim/count, import, inventory, managed-debt, tombstone and attachment
guarantee. It requires the application supporting migration 16's two new tables.

`budget_revisions` records every append-only revision, not just the latest allowance. Its explicit
DTO preserves `id`, `user_id`, `budget_id`, `revision`, `effective_month`, `legacy_trial_month`,
`amount`, `alert_threshold`, `is_active` and `created_at`. Revision chains start at 1 and remain
complete per budget identity. Effective months must be valid `YYYY-MM`; inactive rules can
explicitly contain zero allowance, active rules require a positive allowance, and thresholds are
1..100. Restore retains past and future months, same-month revisions, zero and false values.
It does not require the latest revision to equal the legacy budget's amount: a future rule and
the current legacy trial may intentionally differ.

`legacy_trial_month` is explicit even when empty in the backup DTO. A nonempty value is permitted
only on revision 1 and must be the month immediately before `effective_month`. The domain writes
it for an existing legacy scope whose first recorded rule begins next month. Restore preserves
that declaration and the original `Budget.Amount`/threshold; it never infers legacy status from
timestamps, creates an earlier revision or grants a trial month to a new scope. The domain model's
API `omitempty` tag does not remove this field from the backup contract.

`net_worth_decisions` preserves every append-only revision per source, including
`source_revision` and all three `represented_by_*` evidence fields. Source kinds are `lending`,
`debt_plan` and `reminder`; representation additionally permits `account`. Decision values are
`pending`, `include` and `represented`. Include/pending have explicit empty representation fields.
Stored SHA-256 evidence remains opaque: stale values are valid history and are never regenerated
from current balances. Missing historical sources or canonical targets remain missing and pending
in the current read model; backup does not recreate them or turn their unknown values into zero.
Their stored identities still cannot reference another owner's existing rows.

Both new row schemas reject unknown fields, case/Go-name aliases, duplicate keys in either order,
missing fields, nulls and wrong scalar types before replacement. Raw budget amounts must be exact
decimal cents, so a positive or negative subcent value cannot be rounded into an accepted amount.
This strictness is local to the new collections; genuine old-format amount rounding is unchanged.
Versions 2.1-2.10 reject either new top-level key even with `[]`, null, zero or an empty string;
aliases and duplicates are also rejected irrespective of where the version occurs. Encoding
cannot relabel new facts as an older version, and unknown versions are rejected in both directions.

Cross-user restore changes ownership and upload paths while preserving business IDs, revision
numbers, effective/trial months, timestamps, decisions and their original evidence. The net worth
domain uses explicit portable fingerprints of economic state; owner IDs, attachment owner paths
and loaded associations must not invalidate an otherwise unchanged confirmation. Restore does
not translate an old fingerprint to make it current. Current include/represented confirmations
remain effective after a genuine cross-user round trip; stale or unavailable evidence stays pending.

Financial replacement clears the target's budget revisions and net worth decisions even when
restoring a genuine 2.1-2.10 file. Absence of historical facts in an old file must not silently merge
with target facts. No migration, export or restore backfills history. Both new table deletions and
insertions share the existing ledger/profile replacement transaction and attachment activation
protocol. Invalid histories, ownership/ID conflicts or pre-commit insertion failures leave the
target ledger, facts, profile and files unchanged. Post-commit attachment outcomes retain the
existing committed/pending recovery contract.

## Restore outcome and response-loss contract

Web submits a stable UUID in `X-Restore-Operation-ID` and retains that identifier, filename and any
explicit non-commit result in browser storage scoped to origin/API/user (never the backup contents).
A repeat with the same ID and file returns its outcome
without replaying replacement. Reusing the ID with another file is rejected. Legacy clients without
the header remain accepted, but cannot reconcile a response they never received.

`GET /restore/:operationID` is authenticated, user-scoped, no-store and read-only. It reports:

- `not_committed`: the attempt was recorded and no ledger replacement committed;
- `committed_pending`: ledger replacement committed, attachment finalization is not durably complete;
- `completed`: replacement and any required attachment finalization completed;
- `unknown`: no confirmed outcome is available; absence of a record is not proof that a request
  still in transit will never arrive.

The commitment marker is written in the same database transaction as replacement. Operational
records use the existing SystemSetting table, keys no longer than 49 bytes, and are excluded from
portable backups. No schema migration is required. Normal attachment finalization and startup
recovery persist completion before another restore may replace that attachment generation. Merely
seeing a generation file is not durable-completion evidence. These guarantees share the existing
single-writer-instance requirement. Operation records are retained; retention/cleanup is not changed
by this repair.

After timeout/network loss, Web offers result reconciliation instead of resubmission. Closing or
reloading retains the pending ID. An unknown or committed-pending result blocks a new restore in
that browser/user until reconciled; no automatic file retry or paid/external operation is triggered.
The same-origin tabs serialize claiming and clearing an operation with a short IndexedDB readwrite
transaction; HTTP work is not held inside that transaction. IndexedDB is used on both HTTPS and LAN
HTTP. If browser storage is unavailable, Web refuses to send a new restore. Error responses retain
only a matching operation ID, state and textual warnings, never transport headers or credentials.
An explicit validation rejection remains non-committed when reopening the dialog. Clearing browser
storage, switching browser profiles or another device bypasses this local journal; it is not a global
restore permission lock. Server-side same-ID replay protection still applies.

## CSV and complete backups are different

The current six-column CSV is a human-readable analysis export, not a round-trip backup. It does
not contain transfer destinations, identities, attachments, debt relationships or the full state.
Its amount remains the original transaction/payment amount: for example, a payment of principal
1000 plus interest 20 exports 1020.00 even if only 20.00 contributes to spending. CSV does not carry
the new policy version, contribution or modes; importing it cannot preserve those facts. Use a
complete 2.10 or 2.11 JSON backup for that purpose. Budget rule and net worth confirmation histories
require 2.11; CSV cannot preserve them.
The transaction importer accepts income/expense rows and transfers with an explicit destination;
it previews errors and refuses invalid commits. Thus a current exported transfer row cannot simply
be imported back. Use complete JSON backup for restoring a ledger; use transaction import for
validated external transaction rows. This repair clarifies the boundary without changing the CSV
columns or pretending a partial export is a complete exchange format.

## Ledger replacement semantics

Restore replaces the user-owned ledger rows represented by the backup. Ownership is rebound to the
authenticated target user, and stored upload references are remapped from source_user_id to that
target user. Backups that mix owners or reference another user's rows are rejected.

Version 2.4 includes an explicit `deleted_at` for every account, category, transaction, budget,
reminder, lending, lending record, template, tag, family member and AI report. `null` denotes an
active row; a timestamp denotes a soft-deleted row. Both active and deleted rows are retained so
historical references and rollback logs remain connected. Missing deletion state in any of these
records is rejected before replacement. Restoring tombstones does not replay balance changes:
account balances, active transactions and spending statistics retain their backed-up state.
Archived accounts, paid-off reminders and settled lending keep their separate state fields.
Disabled budgets, reminders and members remain disabled. Restore also preserves zero-day reminder
advance notice rather than allowing GORM insertion defaults to replace these explicit values.

Schema 12 adds `repayment_requests` as an optional v2.4 collection. Each claim stores the owner,
operation (`reminder` or `lending`), target ID, SHA-256 key and payload hashes, and creation time;
the original client key and payload are not exported. Claims are captured in the same snapshot as
their ledger effects, cleared and restored in the same replacement transaction, and rebound to the
restore target user. Validation rejects mixed owners, missing business targets, malformed hashes,
unsupported operations and duplicate claim scopes. Soft-deleted targets are included in the backup.
Restoring a backup created before this field existed clears current claims along with the replaced
ledger. Such a backup cannot preserve retry protection for payments whose claims were never saved;
operators must reconcile restored balances and payment history before retrying unconfirmed requests
after a legacy restore. Opening a new form does not recover a missing claim. Older application versions do not
understand this field and cannot promise preservation of retry protection.

Every supported envelope must explicitly contain the collections its original exporter emitted:

- v2.1: accounts, categories, transactions, budgets, reminders, lendings, lending_records, templates
  and tags. Family members, AI reports and logs are optional because they were added after the
  earliest 2.1 exporter without changing that version.
- v2.2, v2.3 and v2.4: those nine collections plus family_members, ai_reports, account_logs and
  notification_logs.

Collection `null` and `[]` both explicitly describe an empty database collection. An envelope with
all required collections explicitly empty is a valid intentional empty-ledger restore. A missing
required collection, including a profile-only JSON object, is rejected before profile, database or
file mutations. Optional profile and notification preferences retain their existing behavior.

The 2.1–2.3 codecs remain readable with their original field semantics. Those formats did not
serialize model tombstones. Earlier exporters sometimes excluded deleted rows; later exporters
included them without deletion state. A legacy file cannot distinguish those included deleted rows
from active rows, and restore cannot reconstruct or invent that lost information. Create a new 2.4
backup from the original database when deletion-state preservation is needed. Do not relabel a
legacy JSON file as 2.4.

Creation reads every database collection, profile and notification preference through one database
snapshot. SQLite uses a read transaction whose first SELECT fixes the WAL snapshot; PostgreSQL and
MySQL explicitly request a read-only REPEATABLE READ transaction instead of relying on the server's
default isolation level. MySQL deployments require transactional tables (InnoDB). A concurrent ledger
write may finish during creation, but its account balance, transactions and logs are either all
included or all excluded from that snapshot. A failed query fails creation rather than emitting a
partial backup. The snapshot helper rejects an existing transaction because a nested GORM savepoint
cannot establish a different isolation level.

Creation also takes the attachment maintenance write barrier before opening the database snapshot
and holds it until the attachment contents have been captured. Uploads, deletion, attachment metadata
updates and garbage collection wait for creation to finish, so file contents cannot move while the
database snapshot refers to them. This briefly serializes attachment access, including downloads;
ordinary ledger writes remain available. The barrier has the same single-write-instance requirement
as restore and does not coordinate another process or an operator changing files directly.

## Attachment manifest and restore semantics

When file data is included, every regular file below
upload_root/source_user_id is embedded in the JSON backup. Each attachments entry contains:

- relative_path: canonical slash-separated path relative to the user's directory
- size: decoded byte length
- sha256: SHA-256 of the decoded bytes
- content_base64: complete file contents encoded with standard Base64

Base64 is transport encoding, not encryption. Backup JSON contains recoverable ledger and attachment
data and must be stored and transferred as sensitive data.

Versions 2.3 and 2.4 require the attachments field to be present and make its meaning explicit:

- null means the backup did not include file data; restore preserves the target user's current files
- an array is authoritative; an empty array intentionally replaces current attachments with an empty
  directory
- a missing attachments field is rejected

CreateBackup normally emits an array when an upload service is available, including an empty array
when the user's upload directory is empty. A build without attachment storage support emits null.

Compatibility rules:

- v2.2 requires an attachment array; missing or null is rejected
- v2.1 accepts missing or null and preserves target files, but rejects an attachment array
- unknown versions are rejected before current data is changed

Before changing current data, restore validates and stages the complete manifest. It verifies safe
paths, decoded sizes, SHA-256 digests and Base64, then fsyncs the staged files and directory tree.
The database restore transaction records a permanent desired attachment generation as its final
write. No active attachment directory is renamed before that transaction commits.

After commit, restore moves only forward to the desired generation: it moves the old active
directory aside, activates the staged directory, verifies the internal generation token, and then
removes the previous directory. Each rename and cleanup is followed by a parent-directory fsync.
If activation cannot be proved, the request reports recovery pending instead of a normal success;
the committed stage is retained and startup recovery completes it before routes, schedulers, or
upload GC are enabled. Once the active token is verified, a failure to remove obsolete stage or
previous data is a cleanup warning and is retried without rolling the database or active files back.

Restore/recovery holds the attachment maintenance write barrier. Upload, download, delete, list,
and GC operations hold its read side, so an upload cannot land in a directory being replaced.
Other users' files are never read, replaced, or deleted.

The barrier is process-local. A shared upload root currently supports one write-capable application
instance; multi-replica writers require an external distributed lease and are not a supported
deployment topology.

Empty directories are not represented. Symbolic links and non-regular entries are not followed;
encountering one fails creation. The internal desired-generation setting, restore stage/previous
directories, and generation-token file are operational metadata: they are excluded from backup,
download, upload-reference persistence, and normal GC traversal.

## Notification settings and credentials

Versions 2.3 and 2.4 serialize a dedicated NotificationSettingsBackup DTO containing only portable reminder
preferences: payment-due, budget-alert, lending-due, login and annual-report switches plus advance
days. Delivery enablement, SMTP configuration and recipient identity, endpoint URLs, and shared
credentials are target-instance state and are never serialized.

The 2.3/2.4 JSON preflight rejects notification_settings containing any credential-capable field,
including:

- wecom_webhook
- dingtalk_webhook or dingtalk_secret
- smtp_password
- webhook_url or webhook_secret

Restore updates only those portable preferences and preserves all local delivery configuration and
credentials. When restoring a profile email, an enabled SMTP channel that used the old profile-email
fallback is first pinned to the old local address, preventing the imported profile from silently
redirecting mail. When no target notification row exists, restore creates only the preferences with
all delivery switches disabled and credentials empty. A legacy backup that omits
notification_settings leaves the target row unchanged.

This means a backup/restore is not a credential migration mechanism. Operators must configure and
test notification credentials separately on the target instance.

## Limits and validation

- The serialized backup is limited by storage.restore_max_file_size, 64 MiB by default. Creation and
  restore apply the same bound.
- Each decoded attachment is limited by storage.max_file_size, 10 MiB by default, and total decoded
  attachment bytes must not exceed the restore limit.
- A manifest may contain at most 10,000 files. A relative path may contain at most 4 KiB,
  32 segments, and 255 bytes per segment.
- Streaming JSON preflight allows at most 100,000 total collection records. Transactions,
  account logs, notification logs, repayment requests, budget revisions and net worth decisions
  are individually capped at 100,000; lending records at
  50,000; every other collection, including attachments, at 10,000. Backup creation applies the
  same preflight, so it cannot emit a file restore would reject.
- Absolute paths, traversal, backslashes, NUL bytes, leading user-ID segments, Windows-reserved or
  illegal names, portable case/Unicode collisions, duplicate paths, file/directory collisions,
  invalid Base64, and size/hash mismatches are rejected before replacement.

Byte-size or record-count violations are reported as HTTP 413 with application code 41300.

## Security exclusions

Full backups do not contain or overwrite:

- username, password hash, login failure/lock state or last-login state
- refresh tokens
- API-token rows, including hashes and prefixes
- AI-provider configuration or encrypted API keys
- internal AI-report ProviderRevision (original transaction import fingerprints are included in 2.8)
- notification endpoints, webhook secrets or SMTP passwords
- system-wide settings
- another user's database rows or upload files

Before upgrade or rollback, verify that the target release supports the backup version and its
attachment semantics. Keep the backup encrypted at rest and do not paste JSON or notification
configuration into tickets or logs.
