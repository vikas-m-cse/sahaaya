# SAHAAYA authentication hardening — staged rollout

Prepared against main at 486f247b5bffd38f54e809eff139de88e2143b90.
This is a security patch for review, not a completed production security audit.

## What changed

- Self-service signup provisions only Volunteer or Care Home. The trusted Auth
  trigger creates the profile and role-specific record; the browser no longer
  attempts to upsert identity or role fields after signup.
- The app validates the signed-in identity through Supabase's Auth server before
  routing to a portal. The duplicate cached user profile is kept in memory,
  rather than localStorage. Supabase's own browser session remains necessary.
- Database grants and triggers protect profile IDs, roles and identity email;
  trusted SQL or an authorized server process is required to change roles.
- Role-specific ownership helpers enforce the registered role. These helpers
  are in a non-exposed schema and trigger-only functions cannot be called by
  browser clients. Care homes
  cannot set their own verification state or review checks. Final approval
  requires three actual, distinct uploaded evidence objects under that home.
- Volunteer applications must start in the applied state, and the application
  identity cannot be reassigned by a browser client.
- The outbox uses verified Auth email addresses. Arbitrary browser notification
  inserts are disabled. An incorrect volunteer profile column in the email
  trigger is corrected.
- Password recovery opens the form on a Supabase PASSWORD_RECOVERY event, not
  merely on a URL query parameter. Several unescaped HTML interpolation sites
  in the landing page, portals and shared UI formatters are fixed.

## Deploy safely

1. Back up the database, record the currently approved administrator accounts,
   and make a staging copy. Confirm all existing migrations through
   202611190005 have been applied in order. On manually maintained deployments,
   inspect actual tables, triggers and constraints rather than trusting an empty
   migration history. Check whether email_outbox exists and apply its preceding
   migration if missing. Do not rerun an older auth trigger file after applying
   the new migrations.
2. Inspect existing admins from a trusted SQL Editor (read-only):

   ```sql
   SELECT p.id, p.email, p.created_at, u.email_confirmed_at
   FROM public.profiles p
   LEFT JOIN auth.users u ON u.id = p.id
   WHERE p.role = 'admin'
   ORDER BY p.created_at;
   ```

   Reconcile the result with approved administrators. This patch deliberately
   does not demote or delete existing users. If any unexpected admin account
   exists, investigate account creation and data access, revoke that account's
   access/session through trusted administrative controls, and review logs.
3. Apply supabase/migrations/202612200001_auth_hardening.sql followed by
   202612200002_private_auth_helpers.sql in the staging database using trusted
   migration tooling. Do not expose the sahaaya_private schema via the Data API.
4. Disable outbound mail/webhooks in staging, then run
   supabase/tests/auth_hardening.sql in its SQL Editor. It uses synthetic
   accounts and synthetic storage metadata (not actual files), then rolls back the
   transaction. Do NOT run the fixture test in
   production.
5. Run Node 18+ tests locally: `node --test tests/auth-hardening.test.cjs`.
   With repo dependencies installed, run `npm run build`.
6. Deploy the patched frontend to staging with only the Supabase publishable
   or anon key in Vite. Use VITE_SUPABASE_URL and
   VITE_SUPABASE_PUBLISHABLE_KEY. Never put a service-role key in Vite.
7. Check volunteer/care-home signup both with email confirmation enabled and
   disabled as relevant; confirm an admin signs in; edit a volunteer profile;
   verify a care home through the two-stage document workflow; apply, approve,
   chat and record attendance; test email delivery and logout. Check a reset
   email from a fresh browser and an expired link. Confirm the Supabase Auth
   redirect allowlist includes the actual deployment recovery URL.
8. After successful checks and approval, apply the migration and frontend
   together in a coordinated production maintenance window. Verify SQL grants
   and repeat the non-destructive smoke checks. If deployment fails, stop
   and diagnose; do not roll back by reinstating the insecure old role trigger.

## Local regression results

On 2026-12-20 the complete checked-in schema, Auth trigger, and all twelve
ordered migrations ran successfully in an isolated PGlite PostgreSQL instance.
The expanded SQL regression passed: identity updates and invalid role grants
were blocked; legitimate profile edits, administrative review, evidence-gated
verification, volunteer application, participant chat, host attendance, and
verified-address email queuing worked. All fixture changes were rolled back.
Seven JavaScript tests and the Vite production build also passed. The build
was exercised with a synthetic public configuration; no live app credentials
or hosted database were used. Classic script bundling warnings are expected:
the Vite plugin copies those source scripts into dist.

To reproduce the local SQL test (Node 22+; does not connect to Supabase):

```sh
npm ci
npm install --no-save --package-lock=false @electric-sql/pglite@0.6.3
node supabase/tests/run-local.mjs
# Also exercise an older manually configured role-change trigger:
SAHAAYA_TEST_LEGACY_PROFILE_TRIGGER=1 node supabase/tests/run-local.mjs
```

The harness uses in-memory PostgreSQL (PGlite 0.6.3, PostgreSQL 19) with minimal
Auth and Storage SQL fixtures plus representative client grants. It is not
the hosted Supabase stack, does not perform real sign-in, send email, or
upload files, and cannot establish the deployed project's actual grants or
PostgreSQL version.

## Hosted staging verification

On 2026-12-20 a new, isolated hosted Supabase PostgreSQL 17 project was
initialized from the checked-in schema and all ordered migrations. The full
SQL regression passed before and after the private-helper migration. The
warning-level security advisor returned no findings after the latter migration
(check completed); pre-existing RLS performance recommendations remain.
The local test harness also passed with the optional legacy profile trigger.

An actual Supabase JS SDK smoke test used a temporary, confirmed synthetic Auth
user and the staging publishable key. Incorrect password, valid login with
session tokens, server getUser validation, authenticated profile read, rejection
of a client role edit, successful normal profile edit, token refresh, remote
logout and cleared local session all passed. A trusted read-back confirmed
the role was unchanged and the normal edit persisted. The fixture account
was removed; Auth users, identities, sessions, profiles, volunteers, storage
metadata and email outbox were verified empty. No production credentials or
user data were copied to staging.

## Limits and follow-up

- The hosted SQL and SDK smoke tests are not a full browser end-to-end test.
  Real self-service email confirmation, password reset delivery, storage
  upload/download and outbound email delivery still need a staging browser
  test with an authorized test mailbox and deployment.
- Inspect missing or inconsistent role-specific records before release; do not
  infer privileged roles from editable Auth metadata. Reconcile the approved
  administrator list and actual schema, grants, email configuration,
  historical secrets and deployment state before production changes.
- The security advisor is not a comprehensive audit. The remaining RLS
  performance recommendations should be reviewed separately.
- Profile reads remain broadly available to signed-in users in the existing
  schema. Plan a separate least-privilege profile/read model so contact details
  are shared only with appropriate participants.
- Home evidence file existence is checked at approval; admins must inspect its
  contents. Evidence metadata visibility and post-approval document lifecycle
  still warrant review.
- The patch addresses identified HTML sinks, not every possible XSS path.
  Audit all DOM construction and dependencies, deploy restrictive CSP after
  testing scripts, and consider a server-backed cookie session architecture.
- Supabase JS still persists tokens in browser storage by default. No redesign
  of token persistence, MFA, or session lifetime is included.
- Demo seed data remains in js/db.js and should be separated from production.
  Do not create real accounts with documented demo credentials.
- Verify remaining RLS policies and deployment-specific grants on every table.
  Restrict attendance and other workflows according to the actual product
  rules. No live penetration testing was performed.

## References

- Supabase Auth getUser: https://supabase.com/docs/reference/javascript/auth-getuser
- Password recovery: https://supabase.com/docs/reference/javascript/auth-resetpasswordforemail
- RLS: https://supabase.com/docs/guides/database/postgres/row-level-security
- Column privileges: https://supabase.com/docs/guides/database/postgres/column-level-security
