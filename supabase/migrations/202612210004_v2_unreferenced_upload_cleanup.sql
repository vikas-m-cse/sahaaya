-- Permit the owner to clean up a failed evidence upload, but never delete
-- evidence referenced by their submission or retained after review.
BEGIN;
CREATE POLICY "Home owners remove unreferenced verification uploads"
ON storage.objects FOR DELETE TO authenticated
USING (
  bucket_id='home-verification'
  AND (storage.foldername(name))[1]=auth.uid()::text
  AND EXISTS (
    SELECT 1 FROM public.old_age_homes h
    WHERE h.id=sahaaya_private.get_user_home_id()
      AND h.verification_status='documents_required'
      AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(h.verification_documents) d
        WHERE d->>'path'=storage.objects.name
      )
  )
);
COMMIT;
