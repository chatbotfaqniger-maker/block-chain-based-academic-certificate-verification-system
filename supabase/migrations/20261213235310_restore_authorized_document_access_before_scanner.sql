-- VERITY launch policy: malware scanning is a planned future capability, not a launch prerequisite.
-- Keep certificate objects in private storage and enforce issuer, graduate, staff and
-- approved-verifier authorization. Do not claim that an unscanned document is CLEAN.
-- SHA-256 integrity verification remains mandatory in the application download/preview paths.

begin;

-- Restore the CertificateDocument metadata read path as well. The current
-- production policy also gates non-admin metadata reads on CLEAN, which would
-- leave authorized users unable to obtain the private storage path at launch.
drop policy if exists "verity_document_read_scoped" on public."CertificateDocument";
create policy "verity_document_read_scoped"
on public."CertificateDocument"
for select
to authenticated
using (
  (select private.is_admin())
  or (
    exists (
      select 1
      from public."Organization" o
      join public."Certificate" c on c.id = "CertificateDocument"."certificateId"
      where o.id = "CertificateDocument"."organizationId"
        and c.id = "CertificateDocument"."certificateId"
        and c."organizationId" = o.id
        and o."ownerId" = (select auth.uid())::text
        and o.status = 'APPROVED'
    )
    or exists (
      select 1
      from public."Certificate" c
      where c.id = "CertificateDocument"."certificateId"
        and c."organizationId" = "CertificateDocument"."organizationId"
        and c."graduateId" = (select auth.uid())::text
    )
    or (
      private.is_active_org_staff("organizationId", 'documents:download')
      and exists (
        select 1
        from public."Certificate" c
        where c.id = "CertificateDocument"."certificateId"
          and c."organizationId" = "CertificateDocument"."organizationId"
      )
    )
    or exists (
      select 1
      from public."CertificateAccessGrant" g
      join public."Organization" o on o.id = g."organizationId"
      join public."Certificate" c on c.id = "CertificateDocument"."certificateId"
      where g."certificateId" = "CertificateDocument"."certificateId"
        and c."organizationId" = "CertificateDocument"."organizationId"
        and g.status = 'APPROVED'
        and g."expiresAt" > now()
        and c.status = 'ACTIVE'
        and o."ownerId" = (select auth.uid())::text
        and o.status = 'APPROVED'
        and private.verity_organization_has_capability(o.id, 'VERIFY_CREDENTIALS')
    )
  )
);

drop policy if exists verity_private_certificate_read on storage.objects;
create policy verity_private_certificate_read
on storage.objects
for select to authenticated
using (
  bucket_id = 'verity-certificates'
  and exists (
    select 1
    from public."CertificateDocument" d
    join public."Certificate" c
      on c.id = d."certificateId"
     and c."organizationId" = d."organizationId"
    where d."storagePath" = objects.name
      and d."organizationId" = (storage.foldername(objects.name))[1]
      and d."certificateId" = (storage.foldername(objects.name))[2]
      and (
        (select private.is_admin())
        or exists (
          select 1 from public."Organization" o
          where o.id = d."organizationId"
            and o."ownerId" = auth.uid()::text
            and o.status = 'APPROVED'
        )
        or c."graduateId" = auth.uid()::text
        or private.is_active_org_staff(d."organizationId", 'documents:download')
      )
  )
);

commit;
