-- Privacy-preserving VERITY AI feedback signals.
-- Raw conversations and message bodies are deliberately not persisted.
create table if not exists public."AiFeedback" (
  "id" uuid primary key default gen_random_uuid(),
  "userId" text null references public."User"("id") on delete set null,
  "experience" text not null check ("experience" in ('VISITOR','GRADUATE','ORGANIZATION','ADMIN')),
  "rating" text not null check ("rating" in ('HELPFUL','NOT_HELPFUL')),
  "reason" text null check ("reason" is null or "reason" in ('INCORRECT','OUTDATED','UNCLEAR','MISSING_STEPS','WRONG_ROLE','OTHER')),
  "messageFingerprint" text not null check (length("messageFingerprint")=64),
  "sourcePaths" text[] not null default '{}',
  "createdAt" timestamptz not null default now()
);
create index if not exists "AiFeedback_createdAt_idx" on public."AiFeedback" ("createdAt" desc);
create index if not exists "AiFeedback_rating_createdAt_idx" on public."AiFeedback" ("rating","createdAt" desc);
alter table public."AiFeedback" enable row level security;
revoke all on public."AiFeedback" from public, anon, authenticated;
grant select, insert on public."AiFeedback" to service_role;
