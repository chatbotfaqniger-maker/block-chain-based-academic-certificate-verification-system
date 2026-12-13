INSERT INTO public."User"(id,"fullName",email,role) VALUES
 ('10000000-0000-4000-8000-000000000001','ICT Officer','ict@verity.test','GRADUATE'),
 ('20000000-0000-4000-8000-000000000002','Institution Owner','owner@verity.test','EMPLOYER');
INSERT INTO public."Organization"(id,name,type,status,"ownerId")
VALUES ('org-integrity','Integrity Test Institution','INSTITUTION','APPROVED','20000000-0000-4000-8000-000000000002');
INSERT INTO public."OrganizationCapability"(id,"organizationId",capability,status)
VALUES ('cap-integrity','org-integrity','ISSUE_CREDENTIALS','APPROVED');
INSERT INTO public."InstitutionICTStaff"(id,"organizationId","userId",permissions,status)
VALUES ('ict-integrity','org-integrity','10000000-0000-4000-8000-000000000001',ARRAY['roster:manage'],'ACTIVE');

-- ICT can stage and submit, but cannot move the batch into the worker queue.
SET request.jwt.claim.sub='10000000-0000-4000-8000-000000000001';
SET request.jwt.claim.role='authenticated';
SET ROLE authenticated;
INSERT INTO public."StudentRosterImport"(id,"organizationId","uploadedBy","fileName","totalRows","rejectedRows","totalChunks",status)
VALUES ('batch-integrity','org-integrity','10000000-0000-4000-8000-000000000001','approved-roster.csv',1,0,1,'UPLOADING');
INSERT INTO public."StudentImportChunk"(id,"batchId","organizationId","chunkIndex",rows,"contentHash","createdBy")
VALUES ('chunk-integrity','batch-integrity','org-integrity',0,
 '[{"studentNumber":"CS/001","fullName":"Ada Example","faculty":"Science","department":"Computer Science","programme":"Computer Science","qualification":"BSc Computer Science","classification":"First Class","awardDate":"2026-10-15","academicSession":"2025/2026"}]'::jsonb,
 repeat('a',64),'10000000-0000-4000-8000-000000000001');
DO $$ BEGIN
 BEGIN
   UPDATE public."StudentRosterImport" SET status='QUEUED' WHERE id='batch-integrity';
 EXCEPTION WHEN OTHERS THEN
   NULL; -- Expected denial: ICT cannot queue an import.
 END;
 IF (SELECT status FROM public."StudentRosterImport" WHERE id='batch-integrity') <> 'UPLOADING' THEN
   RAISE EXCEPTION 'ICT must not be able to queue an import without owner approval';
 END IF;
END $$;
UPDATE public."StudentRosterImport" SET status='AWAITING_APPROVAL',"submittedAt"=now()
WHERE id='batch-integrity' AND status='UPLOADING';
RESET ROLE;

DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM public."StudentRoster" WHERE "organizationId"='org-integrity') THEN
   RAISE EXCEPTION 'Roster records were committed before owner approval';
 END IF;
END $$;

-- Only the institution owner can approve the staged batch.
SET request.jwt.claim.sub='20000000-0000-4000-8000-000000000002';
SET request.jwt.claim.role='authenticated';
SET ROLE authenticated;
UPDATE public."StudentRosterImport" SET status='QUEUED',"approvedBy"='20000000-0000-4000-8000-000000000002',"approvedAt"=now()
WHERE id='batch-integrity' AND status='AWAITING_APPROVAL';
RESET ROLE;

SET request.jwt.claim.role='service_role';
SET ROLE service_role;
SELECT public.process_next_student_import_chunk();
RESET ROLE;

DO $$ BEGIN
 IF (SELECT count(*) FROM public."StudentRoster" WHERE "organizationId"='org-integrity') <> 1 THEN
   RAISE EXCEPTION 'Approved roster batch was not committed by the worker';
 END IF;
 IF (SELECT status FROM public."StudentRosterImport" WHERE id='batch-integrity') NOT IN ('COMPLETED','PARTIAL') THEN
   RAISE EXCEPTION 'Approved import did not reach a terminal processing state';
 END IF;
END $$;

-- ICT submits a correction request; owner approval applies it atomically.
SET request.jwt.claim.sub='10000000-0000-4000-8000-000000000001';
SET request.jwt.claim.role='authenticated';
SET ROLE authenticated;
INSERT INTO public."StudentRosterCorrectionRequest"(id,"organizationId","rosterId","requestedBy","originalRecord","proposedRecord",reason)
SELECT 'roster-correction','org-integrity',r.id,'10000000-0000-4000-8000-000000000001',
 to_jsonb(r),to_jsonb(r)||'{"fullName":"Ada Corrected"}'::jsonb,'Correct official spelling from approved student evidence'
FROM public."StudentRoster" r WHERE r."organizationId"='org-integrity';
RESET ROLE;

SET request.jwt.claim.sub='20000000-0000-4000-8000-000000000002';
SET request.jwt.claim.role='authenticated';
SET ROLE authenticated;
SELECT public.verity_decide_student_roster_correction('roster-correction','APPROVED','Checked against official record');
RESET ROLE;

DO $$ BEGIN
 IF (SELECT "fullName" FROM public."StudentRoster" WHERE "organizationId"='org-integrity') <> 'Ada Corrected' THEN
   RAISE EXCEPTION 'Owner-approved correction was not applied';
 END IF;
 IF has_table_privilege('authenticated','public."StudentRoster"','UPDATE')
    OR has_table_privilege('authenticated','public."StudentRoster"','DELETE') THEN
   RAISE EXCEPTION 'Authenticated users retain direct StudentRoster mutation privileges';
 END IF;
END $$;

-- Credential correction approval never changes the original certificate row.
SET request.jwt.claim.role='service_role';
SET ROLE service_role;
INSERT INTO public."Certificate"(
 id,"certificateId",digest,"organizationId","studentName","studentNumber",institution,faculty,department,
 programme,qualification,classification,"awardDate",status
) VALUES (
 'cert-original','VRT-ORIGINAL',repeat('b',64),'org-integrity','Ada Example','CS/001',
 'Integrity Test Institution','Science','Computer Science','Computing','BSc Computer Science',NULL,
 timestamp '2026-10-15 00:00:00','ACTIVE'
);
RESET ROLE;

SET request.jwt.claim.sub='10000000-0000-4000-8000-000000000001';
SET request.jwt.claim.role='authenticated';
SET ROLE authenticated;
DO $block$ BEGIN
  BEGIN
    INSERT INTO public."CredentialCorrectionRequest"(
      id,"organizationId","certificateRowId","certificateId","originalDigest","proposedRecord",reason,"requestedBy"
    ) VALUES (
      'credential-correction-partial','org-integrity','cert-original','VRT-ORIGINAL',repeat('b',64),
      '{"studentName":"Ada Corrected"}'::jsonb,
      'Correct award record based on official Senate evidence','10000000-0000-4000-8000-000000000001'
    );
    RAISE EXCEPTION 'A partial proposed credential snapshot was unexpectedly accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $block$;
INSERT INTO public."CredentialCorrectionRequest"(id,"organizationId","certificateRowId","certificateId","originalDigest","proposedRecord",reason,"requestedBy")
VALUES ('credential-correction','org-integrity','cert-original','VRT-ORIGINAL',repeat('b',64),
 '{"studentName":"Ada Corrected","studentNumber":"CS/001","institution":"Integrity Test Institution","faculty":"Science","department":"Computer Science","programme":"Computing","qualification":"BSc Computer Science","classification":null,"awardDate":"2026-10-15"}'::jsonb,
 'Correct award record based on official Senate evidence','10000000-0000-4000-8000-000000000001');
RESET ROLE;

SET request.jwt.claim.sub='20000000-0000-4000-8000-000000000002';
SET request.jwt.claim.role='authenticated';
SET ROLE authenticated;
SELECT public.verity_decide_credential_correction('credential-correction','APPROVED','Authorized separate reissuance');
RESET ROLE;

DO $$ BEGIN
 IF (SELECT digest FROM public."Certificate" WHERE id='cert-original') <> repeat('b',64)
    OR (SELECT "certificateId" FROM public."Certificate" WHERE id='cert-original') <> 'VRT-ORIGINAL' THEN
   RAISE EXCEPTION 'Credential correction approval mutated the original issued certificate';
 END IF;
END $$;

-- A replacement is linked only after a distinct credential is issued and the
-- original is separately revoked with a reason/status event.
SET request.jwt.claim.role='service_role';
SET ROLE service_role;
UPDATE public."Certificate" SET status='REVOKED' WHERE id='cert-original';
INSERT INTO public."Certificate"(
 id,"certificateId",digest,"organizationId","studentName","studentNumber",institution,faculty,department,
 programme,qualification,classification,"awardDate",status
) VALUES
 ('cert-wrong','VRT-WRONG',repeat('d',64),'org-integrity','Ada Corrected','CS/999',
  'Integrity Test Institution','Science','Computer Science','Computing','BSc Computer Science',NULL,
  timestamp '2026-10-15 00:00:00','ACTIVE'),
 ('cert-replacement','VRT-REPLACEMENT',repeat('c',64),'org-integrity','Ada Corrected','CS/001',
  'Integrity Test Institution','Science','Computer Science','Computing','BSc Computer Science',NULL,
  timestamp '2026-10-15 00:00:00','ACTIVE');
RESET ROLE;

SET request.jwt.claim.sub='20000000-0000-4000-8000-000000000002';
SET request.jwt.claim.role='authenticated';
SET ROLE authenticated;
DO $block$ BEGIN
  BEGIN
    PERFORM public.verity_link_credential_replacement('credential-correction','cert-replacement');
    RAISE EXCEPTION 'A revoked original without a recorded reason must not be linked';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM='A revoked original without a recorded reason must not be linked' THEN RAISE; END IF;
    IF SQLERRM <> 'Revoke the original credential with a documented reason before linking its replacement' THEN RAISE; END IF;
  END;
END $block$;
RESET ROLE;

SET request.jwt.claim.role='service_role';
SET ROLE service_role;
UPDATE public."Certificate" SET "revokedAt"=now(),"revokeReason"='Corrected award record after institution review'
WHERE id='cert-original';
RESET ROLE;

SET request.jwt.claim.sub='20000000-0000-4000-8000-000000000002';
SET request.jwt.claim.role='authenticated';
SET ROLE authenticated;
DO $block$ BEGIN
  BEGIN
    PERFORM public.verity_link_credential_replacement('credential-correction','cert-wrong');
    RAISE EXCEPTION 'An unrelated certificate must not be linked as the replacement';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM='An unrelated certificate must not be linked as the replacement' THEN RAISE; END IF;
  END;
END $block$;
SELECT public.verity_link_credential_replacement('credential-correction','cert-replacement');
RESET ROLE;

DO $$ BEGIN
 IF (SELECT status FROM public."CredentialCorrectionRequest" WHERE id='credential-correction') <> 'REISSUED' THEN
   RAISE EXCEPTION 'Replacement credential was not linked';
 END IF;
 IF (SELECT "replacementCertificateRowId" FROM public."CredentialCorrectionRequest" WHERE id='credential-correction') <> 'cert-replacement' THEN
   RAISE EXCEPTION 'Replacement certificate reference was not stored';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM public."AuditEvent" WHERE action='CREDENTIAL_CORRECTION_REISSUED') THEN
   RAISE EXCEPTION 'Replacement linkage was not audited';
 END IF;
END $$;


-- An approved EMPLOYER/organization issuer owner can submit and approve a roster.
INSERT INTO public."User"(id,"fullName",email,role)
VALUES ('30000000-0000-4000-8000-000000000003','Organization Owner','org-owner@verity.test','EMPLOYER');
INSERT INTO public."Organization"(id,name,type,status,"ownerId")
VALUES ('org-employer','Employer Issuer','EMPLOYER','APPROVED','30000000-0000-4000-8000-000000000003');
INSERT INTO public."OrganizationCapability"(id,"organizationId",capability,status)
VALUES ('cap-employer','org-employer','ISSUE_CREDENTIALS','APPROVED');
SET request.jwt.claim.sub='30000000-0000-4000-8000-000000000003';
SET request.jwt.claim.role='authenticated';
SET ROLE authenticated;
INSERT INTO public."StudentRosterImport"(id,"organizationId","uploadedBy","fileName","totalRows","rejectedRows","totalChunks",status)
VALUES ('batch-employer','org-employer','30000000-0000-4000-8000-000000000003','employees.xlsx',1,0,1,'UPLOADING');
INSERT INTO public."StudentImportChunk"(id,"batchId","organizationId","chunkIndex",rows,"contentHash","createdBy")
VALUES ('chunk-employer','batch-employer','org-employer',0,
 '[{"studentNumber":"EMP/001","fullName":"Grace Employee","faculty":"Operations","department":"Technology","programme":"Systems","qualification":"Professional Certificate","classification":"","awardDate":"2026-11-01","academicSession":"2026"}]'::jsonb,
 repeat('e',64),'30000000-0000-4000-8000-000000000003');
UPDATE public."StudentRosterImport" SET status='AWAITING_APPROVAL',"submittedAt"=now()
WHERE id='batch-employer';
UPDATE public."StudentRosterImport" SET status='QUEUED',"approvedBy"='30000000-0000-4000-8000-000000000003',"approvedAt"=now()
WHERE id='batch-employer' AND status='AWAITING_APPROVAL';
RESET ROLE;
SET request.jwt.claim.role='service_role';
SET ROLE service_role;
SELECT public.process_next_student_import_chunk();
RESET ROLE;
DO $block$ BEGIN
 IF (SELECT status FROM public."StudentRosterImport" WHERE id='batch-employer') <> 'COMPLETED' THEN
   RAISE EXCEPTION 'Approved organization issuer import was not processed after owner approval';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM public."StudentRoster" WHERE "organizationId"='org-employer' AND "studentNumber"='EMP/001') THEN
   RAISE EXCEPTION 'Approved organization issuer roster row was not committed';
 END IF;
END $block$;
