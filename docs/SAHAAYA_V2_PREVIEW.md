# Sahaaya 2.0 — staging preview

The new React/TypeScript application lives at `/v2/` and is intentionally
separate from the original Vite pages. Do not merge or promote this branch
without reviewing the staging experience and planning the production cutover.

## Run and verify

```sh
npm ci
npm run typecheck:v2
npm test
npm run build
npm run preview
```

Open /v2/ (not the original routes). The V2 application defaults to the
existing isolated staging Supabase project. For other environments supply
**both** `VITE_V2_SUPABASE_URL` and `VITE_V2_SUPABASE_PUBLISHABLE_KEY` at build
time. These are public client values; never put a service-role or secret key
in frontend configuration. Do not use a production account in staging.
Before testing confirmation/recovery, add the exact /v2/ preview redirect
URL in staging Supabase Auth URL Configuration, and configure authorized SMTP
as appropriate. No new paid service is required for the preview.

## Architecture

- React, TypeScript, React Router, TanStack Query with a 30-second stale
  time, role-level lazy bundles, field validation, and shared responsive components.
- Public catalog is read directly from the RLS-protected public projection:
  verified care homes, currently available opportunities and actual aggregates.
  No seeded listings or invented metrics.
- Supabase Auth manages JWTs, refresh, and sessions; the browser obtains a
  verified user and resolves their server-provisioned profile and role. Route
  guards are UX only; PostgreSQL RLS, constraints, grants and triggers remain
  authoritative. Account-specific query keys and logout cache clearing protect
  against stale cross-account display. Passwords are handled by Auth, not tables
  or frontend state persistence.
- Volunteer: discover/filter/recommend, apply, cancellation, messages, schedule,
  attendance history, feedback and profile preferences.
- Coordinator: publish/edit activities, review applications, chat, mark
  attendance, cancel without deleting history, verification evidence and profile.
- Administrator: review homes, request documents, approve or reject after
  verification, browse people and activities.
- Documents remain in the private storage bucket; authorized signed links
  expire after 60 seconds. Own unreferenced uploads can be removed during
  document review; sequential cleanup of synthetic staging metadata was
  verified using the authenticated Storage API. Submitted paths remain protected.
- Migration 202612210003 adds a SECURITY INVOKER transactional attendance RPC.
  Host ownership, status, and start time are checked; duplicate requests do
  not add hours twice. The existing v1 paths are unchanged. SQL regression
  fixtures run in a transaction and roll back.

## Remaining before production

Review complete email confirmation/reset delivery on the preview domain, all
edge cases and accessibility; test at higher load; migrate the remaining
legacy features (notification center, administrative actions and other advanced
features) and move the public catalog to bounded pages when volume warrants it.
Chat uses polling, not realtime subscriptions. The existing catalog projection
is intentionally retained for compatibility. Multi-step profile and evidence
writes still require further transactional improvements. The v2 attendance RPC
does not replace or restrict legacy direct table writes.

For cutover, verify backups, stage the migrations and compare baseline row
counts, set the production public build configuration, validate role workflows
and permissions, then approve a separate production promotion. Never point
preview testing at production.
