-- Personal secret links: opening one signs that person in with no email or password.
-- Only a SHA-256 hash of each link's key is stored. Run these in the SQL editor:
--   select chewy_make_link('someone@example.com', 'Rani');   -- returns the link
--   select chewy_revoke_links('someone@example.com');        -- turns all their links off

create table if not exists public.chewy_access_links (
  id bigint generated always as identity primary key,
  email text not null,
  label text,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
alter table public.chewy_access_links enable row level security;

create or replace function public.chewy_make_link(p_email text, p_label text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  t text;
begin
  insert into public.chewy_allowed_emails (email) values (lower(p_email)) on conflict do nothing;
  t := translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/=', '-_');
  insert into public.chewy_access_links (email, label, token_hash)
  values (lower(p_email), p_label, encode(extensions.digest(t, 'sha256'), 'hex'));
  return 'https://chewylicious.azbarfield.workers.dev/#key=' || t;
end;
$$;

create or replace function public.chewy_revoke_links(p_email text)
returns integer
language sql
security definer
set search_path = ''
as $$
  with r as (
    update public.chewy_access_links set revoked_at = now()
    where lower(email) = lower(p_email) and revoked_at is null
    returning 1
  )
  select count(*)::int from r;
$$;

revoke all on function public.chewy_make_link(text, text) from public, anon, authenticated;
revoke all on function public.chewy_revoke_links(text) from public, anon, authenticated;
