-- Chewylicious companion app: tables, access list and row-level security.
-- Every table is prefixed chewy_ so it can live beside other apps in one project.

create table if not exists public.chewy_allowed_emails (
  email text primary key
);

create table if not exists public.chewy_recipes (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  line text not null default 'sweet' check (line in ('sweet','savory')),
  yield text default '',
  ingredients text default '',
  steps text default '',
  storage text default '',
  notes text default '',
  updated_at timestamptz not null default now()
);

create table if not exists public.chewy_pantry (
  id uuid primary key default gen_random_uuid(),
  item text not null,
  qty text default '',
  loc text default 'Shelf',
  best date,
  note text default '',
  updated_at timestamptz not null default now()
);

create table if not exists public.chewy_money (
  id uuid primary key default gen_random_uuid(),
  type text not null default 'out' check (type in ('in','out')),
  date date not null default current_date,
  amount bigint not null default 0 check (amount >= 0),
  cat text default '',
  note text default '',
  updated_at timestamptz not null default now()
);

create table if not exists public.chewy_events (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  date date not null,
  time text default '',
  kind text default 'other' check (kind in ('drop','prep','shop','other')),
  note text default '',
  updated_at timestamptz not null default now()
);

-- Written only by the chat function (service role). Lets Zane and Claude look into bugs.
create table if not exists public.chewy_chat_log (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  user_email text,
  question text,
  answer text,
  actions jsonb,
  error text,
  usage jsonb
);

create or replace function public.chewy_is_allowed()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.chewy_allowed_emails
    where lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

revoke all on function public.chewy_is_allowed() from public, anon;
grant execute on function public.chewy_is_allowed() to authenticated;

create or replace function public.chewy_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['chewy_recipes','chewy_pantry','chewy_money','chewy_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists chewy_team on public.%I', t);
    execute format('create policy chewy_team on public.%I for all to authenticated using ((select public.chewy_is_allowed())) with check ((select public.chewy_is_allowed()))', t);
    execute format('drop trigger if exists chewy_touch on public.%I', t);
    execute format('create trigger chewy_touch before update on public.%I for each row execute function public.chewy_touch()', t);
  end loop;
end $$;

-- No client policies: only the service role reads or writes these.
alter table public.chewy_allowed_emails enable row level security;
alter table public.chewy_chat_log enable row level security;
