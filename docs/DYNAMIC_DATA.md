# Dynamic Sahaaya

The existing Vite frontend uses the configured Supabase project exclusively. There is no seed database, local simulated identity or local write fallback. Supabase Auth still securely manages sessions.

## Public landing page

- `site_catalog` is an explicitly read-only public projection of verified homes, published activities, approved/attended slot counts and aggregate attendance. It exposes no account identifiers, contact details, verification files, individual applications, or feedback.
- Private, trigger-only PostgreSQL functions refresh the projection in the same transaction as changes to homes, activities, applications and attendance. This uses existing Supabase infrastructure, not a new service.
- The site reloads on entry, focus and every minute while visible. It filters future dates in Asia/Kolkata, hides activities with no free spots, and uses category/day/time selectors against actual data. Public statistics count verified homes, actual hours, and distinct attended activities.
- Empty/unavailable states are not replaced with fabricated values. The applicant's selected activity is carried by UUID through the existing authentication redirect.

## Portals

- Volunteer identity, profile preferences, bio, emergency contact, applied activities, credited hours, attendance and feedback are backed by Supabase. Emergency contact is visible only to its owning volunteer; feedback can be read only by the submitting volunteer, hosting home and administrators.
- Home coordinators only load their own home. They can publish and edit activity details; duration is calculated from typed times and checked in the database. They can view received feedback. Admin directory and aggregate KPIs no longer merge legacy demo accounts.
- Database checks enforce capacity and reject applications for full or started activities. Browsers cannot modify public catalog rows.
- Auth confirmation / password recovery email delivery and operational email worker setup remain independent tasks; no additional service or SMTP was configured here.

## Deployment

1. Apply `202612210001_dynamic_catalog.sql`, then `202612210002_dynamic_activity_integrity.sql`, to the target Supabase database.
2. Build Vite with its existing Supabase URL and publishable key environment variables (never a service-role key).
3. Deploy the frontend only after the migrations succeed.
4. Test the current public catalog and sign-in/role routes.

Run `node --test tests/*.test.cjs` and the SQL regression `supabase/tests/auth_hardening.sql` in an isolated or staging database. The SQL regression creates synthetic fixtures inside a rolled-back transaction. The public catalog is designed for Sahaaya's current small network; at larger scale replace the singleton projection with paginated per-record projections and incremental counts.
