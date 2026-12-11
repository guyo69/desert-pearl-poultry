-- Fingerprint or face sign-in (passkeys), 11 Dec 2026.
-- One row per device a person turned it on for. Only the `auth` edge function
-- (service role) reads or writes it: no app role can see it, like mfa_factors.
-- The public key is not a secret; the private key never leaves the phone.

create table if not exists public.passkeys (
  id            text primary key,                         -- the credential id the phone gives (base64url)
  staff_id      uuid not null references public.staff(id) on delete cascade,
  public_key    text not null,                            -- COSE public key (base64url)
  sign_count    bigint not null default 0,                -- the phone's signature counter (a copied key shows up as a counter going back)
  transports    text[] not null default '{}',
  backed_up     boolean not null default false,           -- synced by the phone's password manager (Google, iCloud)
  device        text,                                     -- e.g. "Android phone, Chrome", so a person can tell devices apart
  created_at    timestamptz not null default now(),
  last_used_at  timestamptz,
  constraint passkeys_id_len check (length(id) between 16 and 1400),
  constraint passkeys_key_len check (length(public_key) between 32 and 2048)
);
create index if not exists passkeys_staff on public.passkeys (staff_id);

alter table public.passkeys enable row level security;
revoke all on public.passkeys from public, anon, authenticated;
grant all on public.passkeys to service_role;

comment on table public.passkeys is 'Fingerprint or face sign-in (WebAuthn passkeys). Written only by the auth edge function.';
