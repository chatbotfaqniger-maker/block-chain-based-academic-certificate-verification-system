-- Verify uploader-owned, resumable draft persistence and isolation.
-- Isolated uploader and issuer fixtures for the draft test.
INSERT INTO public."User"(id,"fullName",email,role) VALUES
 ('60000000-0000-4000-8000-000000000006','Draft ICT Officer','draft-ict@verity.test','GRADUATE'),
 ('70000000-0000-4000-8000-000000000007','Draft Institution Owner','draft-owner@verity.test','EMPLOYER');
INSERT INTO public."Organization"(id,name,type,status,"ownerId")
VALUES ('org-draft','Draft Test Institution','INSTITUTION','APPROVED','70000000-0000-4000-8000-000000000007');
INSERT INTO public."OrganizationCapability"(id,"organizationId",capability,status)
VALUES ('cap-draft','org-draft','ISSUE_CREDENTIALS','APPROVED');
INSERT INTO public."InstitutionICTStaff"(id,"organizationId","userId",permissions,status)
VALUES ('ict-draft','org-draft','60000000-0000-4000-8000-000000000006',ARRAY['roster:manage'],'ACTIVE');

DO $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_tables WHERE schemaname='public' AND tablename='StudentRosterImportDraft') THEN
   RAISE EXCEPTION 'Persistent roster draft metadata table is missing';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_tables WHERE schemaname='public' AND tablename='StudentRosterImportDraftChunk') THEN
   RAISE EXCEPTION 'Persistent roster draft chunk table is missing';
 END IF;
 IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public."StudentRosterImportDraft"'::regclass) THEN
   RAISE EXCEPTION 'RLS is not enabled for roster drafts';
 END IF;
 IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public."StudentRosterImportDraftChunk"'::regclass) THEN
   RAISE EXCEPTION 'RLS is not enabled for roster draft chunks';
 END IF;
 IF has_table_privilege('anon','public."StudentRosterImportDraft"','SELECT')
    OR has_table_privilege('anon','public."StudentRosterImportDraftChunk"','SELECT') THEN
   RAISE EXCEPTION 'Anonymous users can read persistent roster drafts or chunks';
 END IF;
END $$;

SET request.jwt.claim.sub='60000000-0000-4000-8000-000000000006';
SET request.jwt.claim.role='authenticated';
SET ROLE authenticated;
INSERT INTO public."StudentRosterImportDraft"(
 id,"organizationId","createdBy","fileName","totalRows","totalChunks",status
) VALUES (
 '50000000-0000-4000-8000-000000000005','org-draft',
 '60000000-0000-4000-8000-000000000006','semester-roster.xlsx',2,1,'DRAFT'
);
INSERT INTO public."StudentRosterImportDraftChunk"(
 "draftId","organizationId","chunkIndex",rows,"contentHash","updatedBy"
) VALUES (
 '50000000-0000-4000-8000-000000000005','org-draft',0,
 '[{"rowNumber":2,"studentNumber":"CS/002","fullName":"Grace Example","email":"grace@example.test","faculty":"Science","department":"Computer Science","programme":"Computer Science","qualification":"BSc","classification":"","awardDate":null,"academicSession":"2025/2026"},{"rowNumber":3,"studentNumber":"CS/003","fullName":"Alan Example","email":"","faculty":"Science","department":"Computer Science","programme":"Computer Science","qualification":"BSc","classification":"","awardDate":null,"academicSession":"2025/2026"}]'::jsonb,
 repeat('a',64),'60000000-0000-4000-8000-000000000006'
);
DO $$
BEGIN
 IF (SELECT count(*) FROM public."StudentRosterImportDraftChunk"
     WHERE "draftId"='50000000-0000-4000-8000-000000000005')<>1 THEN
   RAISE EXCEPTION 'Uploader cannot read back its saved draft chunk';
 END IF;
 UPDATE public."StudentRosterImportDraftChunk"
 SET "contentHash"=repeat('b',64),"updatedAt"=now()
 WHERE "draftId"='50000000-0000-4000-8000-000000000005' AND "chunkIndex"=0;
 IF NOT FOUND THEN RAISE EXCEPTION 'Uploader cannot update a saved draft chunk'; END IF;
END $$;

-- Manifest chunk counts must match the declared row count.
DO $$
BEGIN
 BEGIN
  INSERT INTO public."StudentRosterImportDraft"(
   id,"organizationId","createdBy","fileName","totalRows","totalChunks",status
  ) VALUES (
   '51000000-0000-4000-8000-000000000005','org-draft',
   '60000000-0000-4000-8000-000000000006','invalid-manifest.xlsx',101,1,'DRAFT'
  );
  RAISE EXCEPTION 'An inconsistent draft manifest was unexpectedly accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
END $$;

-- Chunk hashes must be valid lowercase SHA-256 hex.
INSERT INTO public."StudentRosterImportDraft"(
 id,"organizationId","createdBy","fileName","totalRows","totalChunks",status
) VALUES (
 '52000000-0000-4000-8000-000000000005','org-draft',
 '60000000-0000-4000-8000-000000000006','hash-check.xlsx',1,1,'DRAFT'
);
DO $$
BEGIN
 BEGIN
  INSERT INTO public."StudentRosterImportDraftChunk"(
   "draftId","organizationId","chunkIndex",rows,"contentHash","updatedBy"
  ) VALUES (
   '52000000-0000-4000-8000-000000000005','org-draft',0,
   '[{"rowNumber":2,"studentNumber":"CS/004","fullName":"Hash Check","email":"","faculty":"Science","department":"Computer Science","programme":"Computer Science","qualification":"BSc","classification":"","awardDate":null,"academicSession":"2025/2026"}]'::jsonb,
   repeat('z',64),'60000000-0000-4000-8000-000000000006'
  );
  RAISE EXCEPTION 'A malformed SHA-256 draft chunk hash was unexpectedly accepted';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
END $$;
RESET ROLE;

-- Another authorized issuer user cannot read or edit the uploader's draft.
SET request.jwt.claim.sub='70000000-0000-4000-8000-000000000007';
SET request.jwt.claim.role='authenticated';
SET ROLE authenticated;
DO $$
BEGIN
 IF (SELECT count(*) FROM public."StudentRosterImportDraft"
     WHERE id='50000000-0000-4000-8000-000000000005')<>0 THEN
   RAISE EXCEPTION 'A different issuer account can read another uploader draft';
 END IF;
 IF (SELECT count(*) FROM public."StudentRosterImportDraftChunk"
     WHERE "draftId"='50000000-0000-4000-8000-000000000005')<>0 THEN
   RAISE EXCEPTION 'A different issuer account can read another uploader draft chunk';
 END IF;
END $$;
RESET ROLE;

-- Drafts are not roster import batches and therefore cannot be consumed by the worker.
DO $$
BEGIN
 IF EXISTS (SELECT 1 FROM public."StudentRosterImport" WHERE id='50000000-0000-4000-8000-000000000005') THEN
   RAISE EXCEPTION 'A spreadsheet draft was incorrectly inserted as a processable import batch';
 END IF;
END $$;

-- Uploader can discard a draft; chunk data is removed by FK cascade.
SET request.jwt.claim.sub='60000000-0000-4000-8000-000000000006';
SET request.jwt.claim.role='authenticated';
SET ROLE authenticated;
DELETE FROM public."StudentRosterImportDraft"
WHERE id='50000000-0000-4000-8000-000000000005';
RESET ROLE;
DO $$
BEGIN
 IF EXISTS (SELECT 1 FROM public."StudentRosterImportDraftChunk"
            WHERE "draftId"='50000000-0000-4000-8000-000000000005') THEN
   RAISE EXCEPTION 'Deleting a draft did not cascade to its saved chunks';
 END IF;
END $$;
