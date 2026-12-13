# Central account and data plane

BoxingCoach keeps camera capture and recordings on the customer device. The previous analysis engine and its application endpoints have been removed. Supabase stores identity, account status, roles, centers, subscriptions, feature flags, member profiles, legacy calibration data, session summaries, and administrative audit events.

## Security model

- `PLATFORM_ADMIN` can manage accounts, centers, subscriptions, operational records and member training sessions across centers. Member ownership and validated report fields remain immutable.
- `CENTER_OWNER` can manage `COACH` and `MEMBER` accounts in the same center.
- `COACH` can access member profiles and training sessions in the same center.
- `MEMBER` can access only their own profile, calibration, and sessions.
- Every data policy calls `account_is_active()`, so suspending an account, center, or subscription takes effect on its next request even if its access token has not expired.
- Account access changes increment `token_version` and append an immutable audit record.
- The service role key is used only inside `admin-create-user`; it must never be copied into the desktop package or `.env` file.

## Member levels and combos

Member management uses the existing `training_level` field (1–5). Center owners can add and edit named movement sequences in the separate **Combos by level** screen. Each center can store multiple combos per level. This configuration does not change motion recognition or automatically schedule combos during a session.

Apply `migrations/202610170001_level_combos.sql` in staging first, then deploy the shared web sources after production migration approval. The migration extends the existing `operations_snapshot` and `operations_mutate` RPCs, so the existing Windows worker/API transport remains compatible. Older web clients ignore the additional snapshot field; newer clients show an unavailable message until the migration is applied. SQLite databases are unchanged.

`training_combos` uses center-scoped RLS. Owners write through the guarded RPC; coaches can read their center's combos, and members cannot read or change them. Direct client writes are revoked. Updates check the current version and record an audit entry; retries with the same request ID and input return the original result. Run `node test_policies.mjs` from `tests/rls/` for the in-memory PostgreSQL regression suite. Staging checks must additionally verify actual PostgREST calls and concurrent saves before production rollout.

## Platform owner/member screens

The platform sidebar includes **Owner screens** and **Member screens**. Select a real center, then a member for member screens. Platform administrators can start and finish member sessions, edit levels and combos, register members, manage passes, attendance and payments, and delete members or workouts. Changes retain the real administrator identity in audit records. Member deletion preserves financial history and suspends the account.

Apply migrations through `202610220001_platform_management.sql` in order. Platform operations require an explicit center through `platform_operations_mutate` or `platform_registration_prepare`; these guarded RPCs preserve version checks, request deduplication, target-center checks and auditing. A transaction-local center applies only to verified platform actors and is restored after each call. Normal owner, coach and member scope is unchanged. Session RLS and guarded motion/chat RPCs allow active platform administrators to work across centers. Deploy the updated `register-member` and `coach-chat` functions and restart the updated `backend/central_gateway.py` process. Bundled desktop workers need an explicitly requested release update if they serve this API locally. Existing SQLite data is unchanged.

## Project setup

### Account recovery

The login screen offers username lookup and password reset through the registered contact email. Apply `202610230001_account_recovery.sql`, deploy `account-recovery` with JWT verification disabled (the endpoint must work before login), and restart the central gateway. This does not change synthetic login emails or existing credentials.

Configure `RECOVERY_SMTP_HOST`, `RECOVERY_SMTP_PORT` (465 or 587), `RECOVERY_SMTP_USER`, `RECOVERY_SMTP_PASSWORD` and `RECOVERY_MAIL_FROM` only in Supabase Edge secrets. Use an authorized sending mailbox and its provider's SMTP credentials or app password. Do not put these secrets in the desktop configuration or share them in chat. SMTP transport requires TLS. Until these settings exist, the buttons open the recovery screen but sending is disabled with a clear setup message. A registered contact email is required; accounts without one need administrator assistance.

Eight-digit codes expire after ten minutes and allow five verification attempts. Only keyed hashes are stored. Request responses do not reveal whether an account exists; unknown addresses receive no email. Requests are limited per email and globally. Anonymous and authenticated clients cannot read recovery records or call the service-only RPCs. Codes are consumed atomically before username disclosure or password changes. Successful password reset invalidates application access-token versions, invalidates outstanding codes for the account and records an audit event. Account roles, center membership and suspended status do not change.

Run `node tests/test_registration_edge.mjs`, the existing `tests/rls/test_policies.mjs` suite and central gateway tests. Before enabling email, test delivery and successful recovery using an explicitly approved test mailbox; neither SMTP delivery nor real password changes are exercised by these mock/in-memory tests.

1. Create a Supabase project.
2. Apply every file in `migrations` in filename order with the Supabase CLI or SQL editor. The profile/calibration migrations and platform-operations migration are all required for production.
3. Deploy `admin-create-user` with JWT verification enabled. `SUPABASE_SERVICE_ROLE_KEY` remains an Edge Function secret and is never sent to the client.
4. Bootstrap the first platform administrator in a staging project with a temporary center. First create the temporary center in the SQL editor:

   ```sql
   insert into public.centers(name, code)
   values ('Platform Bootstrap', 'platform-bootstrap');
   ```

   Sign up once as a `MEMBER` with center code `platform-bootstrap`, then promote that account and remove the temporary member data:

   ```sql
   begin;
   delete from public.member_profiles
   where user_id = (select id from public.accounts where username = 'YOUR_USERNAME');
   update public.accounts
   set role = 'PLATFORM_ADMIN', center_id = null, token_version = token_version + 1
   where username = 'YOUR_USERNAME';
   delete from public.centers where code = 'platform-bootstrap';
   commit;
   ```

   Perform this bootstrap once, review the transaction, and create all center-owner accounts from the platform console afterward. Public central signup permits members only; local SQLite mode still supports its original owner signup flow.

5. Disable email confirmation because BoxingCoach signs in with deterministic internal auth emails. Store a real contact email only in `accounts.contact_email`.
6. Build the Windows package with `-SupabaseUrl` and `-SupabasePublishableKey`, or put the same public values in `%LOCALAPPDATA%\BoxingCoach\appsettings.json`. Never place a service-role key in either location.

Production secrets and signing credentials are intentionally absent from this repository.

## SQLite migration

Export the current database without password hashes:

```powershell
python tools\export_sqlite_bundle.py `
  --database backend\boxing_coach.db `
  --output migration\boxing-coach-export.json
```

Validate the export and create mapping templates before any import:

```powershell
python tools\plan_sqlite_migration.py `
  --bundle migration\boxing-coach-export.json `
  --output migration\boxing-coach.migration-plan.json
```

See `docs/SQLITE_MIGRATION.md` for the staging-first procedure and approval gates.

The export preserves legacy IDs for deterministic mapping, but Supabase Auth uses UUIDs. Use this controlled migration order:

1. Keep the source database offline and retain an encrypted backup.
2. Run the exporter and verify the row counts printed for every table.
3. Create centers, then recreate accounts through the administrator function with temporary passwords.
4. Record a `legacy user id -> Supabase auth UUID` mapping and use it to import profiles, calibrations, sessions, and labels.
5. Require each user to change the temporary password. Never import the local PBKDF2 password hashes into `auth.users`.
6. Compare counts and sample records as each role, then keep the old SQLite database read-only until acceptance is complete.

The export file contains personal information and must be encrypted at rest, shared only with the migration operator, and deleted securely after acceptance. Run the first production migration on a staging Supabase project before migrating customer data.

## Operational checks

- Suspend a test account and confirm its next API request is rejected.
- Change a coach to member and confirm center-wide member/session access disappears immediately.
- Confirm a center owner cannot list, create, suspend, or modify accounts in another center.
- Confirm a member cannot read another member's profile, calibration, or session by guessing UUIDs.
- Confirm direct public signup cannot create a `CENTER_OWNER`; create one through the platform account console instead.
- Review `account_audit_logs` after role/status changes and `audit_logs` after center, subscription, feature, and account administration.
- Back up PostgreSQL according to the selected Supabase plan and test restore procedures before launch.

## Retired analysis data

The application no longer reads or writes calibration records or produces scores and feedback. Existing tables, RLS policies, RPC definitions, and historical migrations remain intact for data preservation. Direct database access from older clients is not revoked by this source-only change. Follow the staging/backup/approval plan in [engine removal](../docs/ENGINE_REMOVAL.md) before retiring those database interfaces or dropping any data.
