// Isolated PostgreSQL/WASM regression harness. Never connects to a Supabase project.
// Auth and Storage are minimal SQL fixtures; hosted Auth/Storage APIs are not simulated.
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import fs from 'node:fs/promises'
import path from 'node:path'
const root = path.resolve(import.meta.dirname, '../..')
const db = new PGlite({ extensions: { pgcrypto, 'uuid-ossp': uuid_ossp } })
const bootstrap = `
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE SCHEMA storage;
GRANT USAGE ON SCHEMA public, auth, storage TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
CREATE TABLE auth.users (
  id uuid PRIMARY KEY, aud text, role text, email text, phone text,
  email_confirmed_at timestamptz, raw_user_meta_data jsonb,
  created_at timestamptz, updated_at timestamptz
);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
SELECT COALESCE(NULLIF(current_setting('request.jwt.claim.sub',true), ''), NULLIF(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid;
$$;
CREATE TABLE storage.buckets (id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
CREATE TABLE storage.objects (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text REFERENCES storage.buckets(id), name text NOT NULL, UNIQUE (bucket_id,name));
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON storage.objects TO anon, authenticated, service_role;
CREATE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT (string_to_array(name, '/'))[1:cardinality(string_to_array(name, '/'))-1]
$$;
`
try {
  await db.exec(bootstrap)
  console.log('PostgreSQL:',(await db.query('select version()')).rows[0].version)
  const run = async name => {
    try {
      await db.exec(await fs.readFile(path.join(root, name),'utf8'))
      console.log('PASS', name)
    } catch(e) {
      console.log('FAIL', name, e.code, e.message, e.detail ?? '', e.where ?? '')
      throw e
    }
  }
  await run('supabase/schema.sql')
  await run('supabase/auth_triggers.sql')
  for (const f of (await fs.readdir(path.join(root,'supabase/migrations'))).sort()) {
    if (f.endsWith('_private_auth_helpers.sql') && process.env.SAHAAYA_TEST_LEGACY_PROFILE_TRIGGER === '1') {
      // Reproduce the optional role trigger found in an older deployment.
      await db.exec(`
        CREATE FUNCTION public.prevent_unauthorized_profile_role_change()
        RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
        BEGIN
          IF NEW.role IS DISTINCT FROM OLD.role AND auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
            RAISE EXCEPTION 'Only a platform administrator can change account roles.';
          END IF;
          RETURN NEW;
        END;
        $$;
        CREATE TRIGGER protect_profile_role_change BEFORE UPDATE OF role ON public.profiles
        FOR EACH ROW EXECUTE FUNCTION public.prevent_unauthorized_profile_role_change();
      `)
      console.log('Installed legacy profile trigger fixture')
    }
    await run('supabase/migrations/'+f)
  }
  await run('supabase/tests/auth_hardening.sql')
  await run('supabase/tests/v2_storage_policy.sql')
  const { count } = (await db.query('SELECT count(*) FROM auth.users')).rows[0]
  if (Number(count) !== 0) throw new Error('Regression fixtures were not rolled back')
  console.log('Fixtures remaining after rollback:', count)
} catch(e) { console.error('Regression failed:', e.message); process.exitCode = 1 }
finally { await db.close() }
