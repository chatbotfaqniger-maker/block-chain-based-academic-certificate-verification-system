-- Enforce quarantine at the Storage API boundary as well as document-row RLS.
-- No non-admin reader may fetch an original certificate object until scanStatus is CLEAN.

drop policy if exists verity_private_certificate_read on storage.objects;
create policy verity_private_certificate_read
on storage.objects for select to authenticated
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
        private.is_admin()
        or (
          d."scanStatus" = 'CLEAN'
          and (
            exists (
              select 1 from public."Organization" o
              where o.id = d."organizationId"
                and o."ownerId" = auth.uid()::text
                and o.status = 'APPROVED'
            )
            or c."graduateId" = auth.uid()::text
            or private.is_active_org_staff(d."organizationId", 'documents:download')
          )
        )
      )
  )
);

drop policy if exists verity_storage_granted_verifier_read on storage.objects;
create policy verity_storage_granted_verifier_read
on storage.objects for select to authenticated
using (
  bucket_id = 'verity-certificates'
  and exists (
    select 1
    from public."CertificateDocument" d
    join public."Certificate" c
      on c.id = d."certificateId"
     and c."organizationId" = d."organizationId"
    join public."CertificateAccessGrant" g
      on g."certificateId" = d."certificateId"
    join public."Organization" o
      on o.id = g."organizationId"
    where d."storagePath" = objects.name
      and d."organizationId" = (storage.foldername(objects.name))[1]
      and d."certificateId" = (storage.foldername(objects.name))[2]
      and d."scanStatus" = 'CLEAN'
      and g.status = 'APPROVED'
      and g."expiresAt" > now()
      and c.status = 'ACTIVE'::public."CertificateStatus"
      and o."ownerId" = auth.uid()::text
      and private.verity_organization_has_capability(o.id, 'VERIFY_CREDENTIALS')
  )
);
