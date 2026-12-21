-- Local PGlite-only RLS check; hosted Storage requires the Storage API and
-- protects storage.objects from direct SQL deletion.
BEGIN;
INSERT INTO auth.users (id,aud,role,email,email_confirmed_at,raw_user_meta_data,created_at,updated_at)
VALUES ('fc007320-4e8e-49e4-a2d1-000000000001','authenticated','authenticated',
'v2-storage-home@example.invalid',now(),'{"role":"home","home_name":"Storage test"}',now(),now());
UPDATE public.old_age_homes SET verification_status='documents_required'
WHERE profile_id='fc007320-4e8e-49e4-a2d1-000000000001';
INSERT INTO storage.objects(bucket_id,name) VALUES
('home-verification','fc007320-4e8e-49e4-a2d1-000000000001/referenced.pdf'),
('home-verification','fc007320-4e8e-49e4-a2d1-000000000001/unused.pdf'),
('home-verification','fc007320-4e8e-49e4-a2d1-000000000002/other.pdf');
UPDATE public.old_age_homes SET verification_documents='[{"kind":"legal_registration","path":"fc007320-4e8e-49e4-a2d1-000000000001/referenced.pdf"}]'
WHERE profile_id='fc007320-4e8e-49e4-a2d1-000000000001';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','fc007320-4e8e-49e4-a2d1-000000000001',true);
SELECT set_config('request.jwt.claims','{"sub":"fc007320-4e8e-49e4-a2d1-000000000001","role":"authenticated"}',true);
DO $$
BEGIN
  DELETE FROM storage.objects WHERE name LIKE '%/referenced.pdf';
  IF FOUND THEN RAISE EXCEPTION 'Referenced evidence could be removed'; END IF;
  DELETE FROM storage.objects WHERE name LIKE '%/other.pdf';
  IF FOUND THEN RAISE EXCEPTION 'Another owner evidence could be removed'; END IF;
  DELETE FROM storage.objects WHERE name LIKE '%/unused.pdf';
  IF NOT FOUND THEN RAISE EXCEPTION 'Unreferenced upload cleanup failed'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
