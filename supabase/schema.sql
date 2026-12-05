-- ===========================================================================
-- Team Finance — schema
--
-- A team's money, by member and by month. Run this file in your Supabase
-- project's SQL editor (Database → SQL editor). Safe to run again: every
-- statement converges, and supabase/tests/run.sh applies it twice to prove it.
--
-- The model:
--
--   member               who uses the app: a Supabase Auth account, with a
--                        name and a role — `admin` (records everything, sees
--                        everything) or `member` (sees their own part).
--   finance_transaction  one entry as it was recorded: a date, money in or
--                        out, the whole amount, why, and who recorded it.
--                        Flagged `base_fee` for the special fee that is kept
--                        out of earnings, or `transfer` for an internal
--                        transfer — money moved within the team, which isn't
--                        earned or spent at all.
--   finance_share        each member's part of it. Several members on one
--                        transaction split the amount equally, to the cent
--                        (the odd cents go to the first few, so the parts
--                        always add up to the whole).
--   finance_help         help between teammates: one member gives another
--                        part of what they earned, for the report. It moves
--                        reported earnings only — the giver's down, the
--                        receiver's up — never the money, the wallet or the
--                        team's figures, since nothing leaves the team.
--   finance_wallet       the team's one wallet, which every transaction but
--                        a base fee moves money in or out of: the month it
--                        starts and the balance it held then. Admins only.
--   finance_screenshot   a screenshot kept with a transaction, as proof for
--                        the report. The image is in the private Storage
--                        bucket `finance-screenshots`, under the
--                        transaction's id; the row says where and what it
--                        is. Admins only, file and row: a screenshot shows
--                        the whole amount, which members don't see.
--
-- Months run from the 20th to the 19th: "November" is Oct 20 – Nov 19. See
-- finance_period() — and src/lib/month.ts, which says the same.
--
-- Who sees what: an admin sees and writes everything. A member sees only
-- their own part — their share of each transaction, their own totals — never
-- another member's. A deactivated member sees nothing.
--
-- First admin: create your account in Supabase (Authentication → Users → Add
-- user), then run, here:
--
--   select finance_make_admin('you@example.com', 'Your Name');
-- ===========================================================================

-- Team Finance gets a Supabase project of its own. Trueward's database has
-- finance tables too, under the same names, so running this file there would
-- swap Trueward's access rules for these and hide every transaction from
-- everyone. Its `app_user` table gives it away; stop before changing anything.
do $$
begin
  if to_regclass('public.app_user') is not null then
    raise exception using message = 'This is the Trueward database, not Team Finance''s.',
      hint = 'Run trueward-finance/supabase/schema.sql here, and this file in the Team Finance project.';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Members
-- ---------------------------------------------------------------------------

create table if not exists member (
  id         uuid primary key references auth.users (id) on delete cascade,
  name       text not null check (char_length(btrim(name)) between 1 and 120),
  email      text not null,
  role       text not null default 'member' check (role in ('admin', 'member')),
  -- Off takes someone out of the app without losing their history.
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Money
-- ---------------------------------------------------------------------------

create table if not exists finance_transaction (
  id              uuid primary key default gen_random_uuid(),
  occurred_on     date not null default current_date,
  direction       text not null check (direction in ('in', 'out')),
  -- The whole amount, before it is split between members. Always positive;
  -- the direction gives the sign.
  amount          numeric(14, 2) not null check (amount > 0),
  -- A base fee is real money, but kept out of earnings: totals show it apart.
  base_fee        boolean not null default false,
  -- An internal transfer, in or out: money moved within the team. Not
  -- earnings, not a fee — totals show it apart and count it nowhere else.
  transfer        boolean not null default false,
  reason          text check (reason is null or char_length(reason) <= 2000),
  created_by      uuid default auth.uid() references member (id) on delete set null,
  -- Kept, so the record still says who made it after the member is gone.
  created_by_name text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create table if not exists finance_share (
  id             uuid primary key default gen_random_uuid(),
  transaction_id uuid not null references finance_transaction (id) on delete cascade,
  -- Null once the member is deleted; the name below keeps the history readable.
  member_id      uuid references member (id) on delete set null,
  member_name    text not null,
  amount         numeric(14, 2) not null check (amount > 0),
  unique (transaction_id, member_id)
);

/*
 * One row, or none until an admin sets it. The wallet starts on a month's
 * first day — a 20th — and every transaction from then on counts: money in
 * adds, money out takes away, transfers too, since they're real money
 * through it. Base fees don't: they're kept out of what the wallet holds.
 * Earlier transactions don't count either.
 */
create table if not exists finance_wallet (
  id              boolean primary key default true check (id),
  starts_on       date not null check (extract(day from starts_on) = 20),
  opening_balance numeric(14, 2) not null check (opening_balance >= 0),
  updated_by_name text,
  updated_at      timestamptz not null default now()
);

/*
 * Help between teammates: what one member gives another of their earnings,
 * for the report. "I earned 1000 and helped Ben with 200" reports me at 800
 * and Ben at 200, while in reality I earned 1000 and Ben nothing. Real
 * earnings, the money in and out, the wallet and the team's monthly figures
 * are untouched: the money never leaves the team. Both members' names are
 * kept, so the record outlives either of them.
 */
create table if not exists finance_help (
  id               uuid primary key default gen_random_uuid(),
  occurred_on      date not null default current_date,
  from_member_id   uuid references member (id) on delete set null,
  from_member_name text not null,
  to_member_id     uuid references member (id) on delete set null,
  to_member_name   text not null,
  amount           numeric(14, 2) not null check (amount > 0),
  reason           text check (reason is null or char_length(reason) <= 2000),
  created_by       uuid default auth.uid() references member (id) on delete set null,
  created_by_name  text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index if not exists finance_help_date_idx on finance_help (occurred_on desc, created_at desc);

/*
 * A screenshot kept with a transaction. The file itself is in Storage (see
 * "Screenshots" below), at `path`: "<transaction id>/<file id>.<ext>". It
 * has no name of its own. On screen and in a download it is named after the
 * transaction's reason, worked out when it's shown (src/lib/screenshots.ts),
 * so editing the reason renames it. `position` keeps the order they were
 * added in. Removing the transaction removes these rows; the app removes the
 * files first (Storage can't be deleted from SQL).
 */
create table if not exists finance_screenshot (
  id              uuid primary key default gen_random_uuid(),
  transaction_id  uuid not null references finance_transaction (id) on delete cascade,
  path            text not null unique,
  content_type    text not null check (content_type in ('image/png', 'image/jpeg', 'image/webp', 'image/gif')),
  size_bytes      integer not null check (size_bytes > 0 and size_bytes <= 10485760),
  position        integer not null default 0,
  created_by_name text,
  created_at      timestamptz not null default now(),
  constraint finance_screenshot_in_its_folder check (starts_with(path, transaction_id::text || '/'))
);

create index if not exists finance_screenshot_transaction_idx on finance_screenshot (transaction_id, position);

-- Transfers came after the first version.
alter table finance_transaction add column if not exists transfer boolean not null default false;
alter table finance_transaction drop constraint if exists finance_transaction_one_kind;
alter table finance_transaction add constraint finance_transaction_one_kind check (not (base_fee and transfer));

create index if not exists finance_transaction_date_idx on finance_transaction (occurred_on desc, created_at desc);
create index if not exists finance_share_transaction_idx on finance_share (transaction_id);
create index if not exists finance_share_member_idx on finance_share (member_id);

-- ---------------------------------------------------------------------------
-- Months
-- ---------------------------------------------------------------------------

/**
 * The month a date counts in, as that month's first day. Months run from the
 * 20th to the 19th: Oct 19 is October, Oct 20 is November, Dec 20 is next
 * January. src/lib/month.ts says the same; change both.
 */
create or replace function public.finance_period(d date)
returns date
language sql
immutable
as $$
  select (date_trunc('month', d) + case when extract(day from d) >= 20 then interval '1 month' else interval '0' end)::date
$$;

-- ---------------------------------------------------------------------------
-- Who may do what
--
-- SECURITY DEFINER so a policy can ask about the caller's member row without
-- the member table's own policies getting in the way.
-- ---------------------------------------------------------------------------

create or replace function public.finance_is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from member where id = auth.uid() and role = 'admin' and active)
$$;

create or replace function public.finance_can_view()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from member where id = auth.uid() and active)
$$;

/**
 * Who can be in a transaction: every active member. An admin gets the whole
 * list; a member gets only themselves, so not even the names behind other
 * members' money reach them.
 */
create or replace function public.finance_members()
returns table (id uuid, name text, email text, role text)
language sql
stable
security definer
set search_path = public
as $$
  select m.id, m.name, m.email, m.role
    from member m
   where finance_can_view()
     and m.active
     and (finance_is_admin() or m.id = auth.uid())
   order by m.role = 'admin' desc, lower(m.name)
$$;

/** The caller's own name, to sign what they record. */
create or replace function public.finance_my_name()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select name from member where id = auth.uid()
$$;

/**
 * Makes an existing Supabase Auth account an admin — how the first admin is
 * made. Run it in the SQL editor; nobody can call it through the API.
 */
create or replace function public.finance_make_admin(p_email text, p_name text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  select id into v_id from auth.users where lower(email) = lower(btrim(p_email));
  if v_id is null then
    raise exception 'No account with that email — add the user under Authentication → Users first.';
  end if;
  insert into member (id, name, email, role, active)
  values (v_id, btrim(p_name), lower(btrim(p_email)), 'admin', true)
  on conflict (id) do update set role = 'admin', active = true, name = excluded.name;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

alter table member enable row level security;
alter table finance_transaction enable row level security;
alter table finance_share enable row level security;
alter table finance_wallet enable row level security;
alter table finance_help enable row level security;
alter table finance_screenshot enable row level security;

-- A member reads their own row; an admin reads everyone's. Changes go through
-- the app's server with the service role (adding someone means creating
-- their account), so there is no write policy at all.
drop policy if exists member_select on member;
create policy member_select on member
  for select using (id = auth.uid() or finance_is_admin());

-- Whole transactions — their total, every member's part — are an admin's to
-- read. A member reads their own shares, and the transactions behind them
-- through finance_my_shares(), which leaves the rest out.
drop policy if exists finance_transaction_select on finance_transaction;
create policy finance_transaction_select on finance_transaction
  for select using (finance_is_admin());

drop policy if exists finance_transaction_write on finance_transaction;
create policy finance_transaction_write on finance_transaction
  for all using (finance_is_admin()) with check (finance_is_admin());

drop policy if exists finance_share_select on finance_share;
create policy finance_share_select on finance_share
  for select using (finance_is_admin() or (finance_can_view() and member_id = auth.uid()));

drop policy if exists finance_share_write on finance_share;
create policy finance_share_write on finance_share
  for all using (finance_is_admin()) with check (finance_is_admin());

-- The wallet is the whole team's money, so it is for admins only.
drop policy if exists finance_wallet_all on finance_wallet;
create policy finance_wallet_all on finance_wallet
  for all using (finance_is_admin()) with check (finance_is_admin());

-- Help: an admin reads and writes all of it; a member reads the help they
-- gave or got — whom it was between is theirs to know — and no other.
drop policy if exists finance_help_select on finance_help;
create policy finance_help_select on finance_help
  for select using (
    finance_is_admin()
    or (finance_can_view() and (from_member_id = auth.uid() or to_member_id = auth.uid()))
  );

drop policy if exists finance_help_write on finance_help;
create policy finance_help_write on finance_help
  for all using (finance_is_admin()) with check (finance_is_admin());

-- Screenshots show whole amounts, so they are for admins only too.
drop policy if exists finance_screenshot_all on finance_screenshot;
create policy finance_screenshot_all on finance_screenshot
  for all using (finance_is_admin()) with check (finance_is_admin());

-- ---------------------------------------------------------------------------
-- Screenshots: the files
--
-- A private bucket. Nothing in it has a public address. An admin reads and
-- writes it through Storage's API as themselves, and these policies on
-- storage.objects let admins, and nobody else, at this bucket only. The app
-- hands the browser short-lived signed links for uploading and viewing, made
-- on the server under the same policies.
--
-- Skipped where there is no Storage (the throwaway database the tests use has
-- a stand-in for it).
-- ---------------------------------------------------------------------------

do $$
begin
  if to_regclass('storage.buckets') is null or to_regclass('storage.objects') is null then
    raise notice 'No Supabase Storage here: the screenshots bucket is skipped.';
    return;
  end if;

  -- 10 MB a file, images only: the database's own check says the same.
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('finance-screenshots', 'finance-screenshots', false, 10485760,
          array['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
  on conflict (id) do update
    set public             = false,
        file_size_limit    = excluded.file_size_limit,
        allowed_mime_types = excluded.allowed_mime_types;

  drop policy if exists finance_screenshots_read on storage.objects;
  create policy finance_screenshots_read on storage.objects
    for select to authenticated
    using (bucket_id = 'finance-screenshots' and public.finance_is_admin());

  drop policy if exists finance_screenshots_insert on storage.objects;
  create policy finance_screenshots_insert on storage.objects
    for insert to authenticated
    with check (bucket_id = 'finance-screenshots' and public.finance_is_admin());

  drop policy if exists finance_screenshots_update on storage.objects;
  create policy finance_screenshots_update on storage.objects
    for update to authenticated
    using (bucket_id = 'finance-screenshots' and public.finance_is_admin())
    with check (bucket_id = 'finance-screenshots' and public.finance_is_admin());

  drop policy if exists finance_screenshots_delete on storage.objects;
  create policy finance_screenshots_delete on storage.objects
    for delete to authenticated
    using (bucket_id = 'finance-screenshots' and public.finance_is_admin());
end $$;

-- ---------------------------------------------------------------------------
-- Writing
-- ---------------------------------------------------------------------------

/**
 * Records a transaction, or replaces one (`p_id`), with its members' shares —
 * in one statement, so a transaction is never left without its split.
 *
 * SECURITY INVOKER: the write policies above decide, so only an admin gets
 * past the first insert. The amount is divided equally in cents; the
 * remainder goes one cent at a time to the first members, in the order given.
 * A transaction is a base fee or an internal transfer (`p_transfer`), or
 * neither — not both.
 */
-- Before transfers. This one takes p_transfer last, with a default, so a
-- caller that doesn't know about transfers still records ordinary ones.
drop function if exists public.finance_save_transaction(uuid, date, text, numeric, boolean, text, uuid[]);
create or replace function public.finance_save_transaction(
  p_id          uuid,
  p_occurred_on date,
  p_direction   text,
  p_amount      numeric,
  p_base_fee    boolean,
  p_reason      text,
  p_members     uuid[],
  p_transfer    boolean default false
)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_id      uuid := p_id;
  v_members uuid[];
  v_count   integer;
  v_cents   bigint;
  v_each    bigint;
  v_extra   bigint;
  i         integer;
begin
  if not finance_is_admin() then
    raise exception using errcode = 'insufficient_privilege', message = 'Only an admin records transactions.';
  end if;
  if p_direction not in ('in', 'out') then
    raise exception using errcode = 'check_violation', message = 'Choose in or out.';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then
    raise exception using errcode = 'check_violation', message = 'The amount must be above zero, to the cent.';
  end if;
  if coalesce(p_base_fee, false) and p_direction <> 'out' then
    raise exception using errcode = 'check_violation', message = 'Only money out can be a base fee.';
  end if;
  if coalesce(p_base_fee, false) and coalesce(p_transfer, false) then
    raise exception using errcode = 'check_violation', message = 'A transaction is a base fee or an internal transfer, not both.';
  end if;

  -- Distinct, in the order given.
  select array_agg(m order by first_at)
    into v_members
    from (
      select m, min(ord) as first_at
        from unnest(p_members) with ordinality as x(m, ord)
       where m is not null
       group by m
    ) d;
  v_count := coalesce(array_length(v_members, 1), 0);
  if v_count = 0 then
    raise exception using errcode = 'check_violation', message = 'Choose at least one member.';
  end if;
  if exists (
    select 1 from unnest(v_members) as g(m)
     where not exists (select 1 from member mm where mm.id = g.m and mm.active)
  ) then
    raise exception using errcode = 'check_violation', message = 'Members must be active members of the team.';
  end if;

  v_cents := round(p_amount * 100)::bigint;
  if v_cents < v_count then
    raise exception using errcode = 'check_violation', message = 'The amount is too small to split between that many members.';
  end if;

  if v_id is null then
    insert into finance_transaction (occurred_on, direction, amount, base_fee, transfer, reason, created_by, created_by_name)
    values (coalesce(p_occurred_on, current_date), p_direction, p_amount, coalesce(p_base_fee, false),
            coalesce(p_transfer, false), nullif(btrim(p_reason), ''), auth.uid(), finance_my_name())
    returning id into v_id;
  else
    update finance_transaction
       set occurred_on = coalesce(p_occurred_on, occurred_on),
           direction   = p_direction,
           amount      = p_amount,
           base_fee    = coalesce(p_base_fee, false),
           transfer    = coalesce(p_transfer, false),
           reason      = nullif(btrim(p_reason), ''),
           updated_at  = now()
     where id = v_id;
    if not found then
      raise exception using errcode = 'no_data_found', message = 'That transaction is gone.';
    end if;
    delete from finance_share where transaction_id = v_id;
  end if;

  v_each := v_cents / v_count;
  v_extra := v_cents - v_each * v_count;
  for i in 1 .. v_count loop
    insert into finance_share (transaction_id, member_id, member_name, amount)
    select v_id, mm.id, mm.name, (v_each + case when i <= v_extra then 1 else 0 end)::numeric / 100
      from member mm
     where mm.id = v_members[i];
  end loop;

  return v_id;
end;
$$;

/**
 * Sets where the wallet starts — a month's first day, the 20th — and the
 * balance it held then. SECURITY INVOKER: the wallet's policy decides, so
 * admins only.
 */
create or replace function public.finance_set_wallet(p_starts_on date, p_opening_balance numeric)
returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  if not finance_is_admin() then
    raise exception using errcode = 'insufficient_privilege', message = 'Only an admin sets the wallet.';
  end if;
  if p_starts_on is null or extract(day from p_starts_on) <> 20 then
    raise exception using errcode = 'check_violation', message = 'The wallet starts on a month''s first day, the 20th.';
  end if;
  if p_opening_balance is null or p_opening_balance < 0 or p_opening_balance <> round(p_opening_balance, 2) then
    raise exception using errcode = 'check_violation', message = 'The starting balance must be zero or more, to the cent.';
  end if;
  insert into finance_wallet (id, starts_on, opening_balance, updated_by_name, updated_at)
  values (true, p_starts_on, p_opening_balance, finance_my_name(), now())
  on conflict (id) do update
    set starts_on       = excluded.starts_on,
        opening_balance = excluded.opening_balance,
        updated_by_name = excluded.updated_by_name,
        updated_at      = excluded.updated_at;
end;
$$;

/**
 * Records help between two members, or replaces one (`p_id`). Both must be
 * active members today, and two different people; the amount above zero, to
 * the cent. SECURITY INVOKER: the write policy decides, so admins only.
 */
create or replace function public.finance_save_help(
  p_id          uuid,
  p_occurred_on date,
  p_from        uuid,
  p_to          uuid,
  p_amount      numeric,
  p_reason      text
)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_id   uuid := p_id;
  v_from text;
  v_to   text;
begin
  if not finance_is_admin() then
    raise exception using errcode = 'insufficient_privilege', message = 'Only an admin records help.';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then
    raise exception using errcode = 'check_violation', message = 'The amount must be above zero, to the cent.';
  end if;
  if p_from is null or p_to is null then
    raise exception using errcode = 'check_violation', message = 'Choose who helps and who is helped.';
  end if;
  if p_from = p_to then
    raise exception using errcode = 'check_violation', message = 'Someone can''t help themselves.';
  end if;
  select fm.name into v_from from finance_members() fm where fm.id = p_from;
  select fm.name into v_to from finance_members() fm where fm.id = p_to;
  if v_from is null or v_to is null then
    raise exception using errcode = 'check_violation', message = 'Help is between active members of the team.';
  end if;

  if v_id is null then
    insert into finance_help (occurred_on, from_member_id, from_member_name, to_member_id, to_member_name,
                              amount, reason, created_by, created_by_name)
    values (coalesce(p_occurred_on, current_date), p_from, v_from, p_to, v_to,
            p_amount, nullif(btrim(p_reason), ''), auth.uid(), finance_my_name())
    returning id into v_id;
  else
    update finance_help
       set occurred_on      = coalesce(p_occurred_on, occurred_on),
           from_member_id   = p_from,
           from_member_name = v_from,
           to_member_id     = p_to,
           to_member_name   = v_to,
           amount           = p_amount,
           reason           = nullif(btrim(p_reason), ''),
           updated_at       = now()
     where id = v_id;
    if not found then
      raise exception using errcode = 'no_data_found', message = 'That help is gone.';
    end if;
  end if;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Reading
--
-- The same figures everywhere:
--
--   total_in      money in, base fees and transfers aside
--   total_out     money out, base fees and transfers aside
--   base_fee      base fees, as a positive amount
--   transfer_in   internal transfers in, as a positive amount
--   transfer_out  internal transfers out, as a positive amount
--   net           total_in − total_out: what was earned, base fees and
--                 transfers left out
--
-- For an admin, across everyone. For a member, across their own shares only
-- — the same functions, so the pages ask one way and the database decides how
-- much they get. SECURITY DEFINER for that choice; each checks
-- finance_can_view() first, so a deactivated member gets nothing.
--
-- Transfers changed these functions' columns, which create or replace can't
-- do, so each is dropped first.
-- ---------------------------------------------------------------------------

/** The shares the caller may count: everyone's for an admin, their own otherwise. */
drop function if exists public.finance_visible_shares();
create function public.finance_visible_shares()
returns table (
  member_id   uuid,
  member_name text,
  amount      numeric,
  occurred_on date,
  direction   text,
  base_fee    boolean,
  transfer    boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select s.member_id, s.member_name, s.amount, t.occurred_on, t.direction, t.base_fee, t.transfer
    from finance_share s
    join finance_transaction t on t.id = s.transaction_id
   where finance_can_view()
     and (finance_is_admin() or s.member_id = auth.uid())
$$;

/**
 * Each month with any record, newest first: its range and its figures.
 * An admin's are the whole team's, counted by transaction; a member's are
 * their own share of each.
 */
drop function if exists public.finance_month_totals();
create function public.finance_month_totals()
returns table (
  period       date,
  starts_on    date,
  ends_on      date,
  transactions bigint,
  total_in     numeric,
  total_out    numeric,
  base_fee     numeric,
  transfer_in  numeric,
  transfer_out numeric,
  net          numeric
)
language sql
stable
security definer
set search_path = public
as $$
  with rows as (
    select t.occurred_on, t.direction, t.base_fee, t.transfer, t.amount
      from finance_transaction t
     where finance_is_admin()
    union all
    select v.occurred_on, v.direction, v.base_fee, v.transfer, v.amount
      from finance_visible_shares() v
     where not finance_is_admin()
  )
  select finance_period(r.occurred_on) as period,
         (finance_period(r.occurred_on) - interval '1 month')::date + 19 as starts_on,
         finance_period(r.occurred_on) + 18 as ends_on,
         count(*),
         coalesce(sum(r.amount) filter (where r.direction = 'in' and not r.base_fee and not r.transfer), 0),
         coalesce(sum(r.amount) filter (where r.direction = 'out' and not r.base_fee and not r.transfer), 0),
         coalesce(sum(r.amount) filter (where r.base_fee), 0),
         coalesce(sum(r.amount) filter (where r.transfer and r.direction = 'in'), 0),
         coalesce(sum(r.amount) filter (where r.transfer and r.direction = 'out'), 0),
         coalesce(sum(case when r.direction = 'in' then r.amount else -r.amount end) filter (where not r.base_fee and not r.transfer), 0)
    from rows r
   group by 1
   order by 1 desc
$$;

/**
 * Each member's figures across every month — every member for an admin, only
 * themselves for a member — and the help they got and gave, which moves
 * their reported earnings (net + help_in − help_out) but not their real ones.
 */
drop function if exists public.finance_member_totals();
create function public.finance_member_totals()
returns table (
  member_id    uuid,
  member_name  text,
  total_in     numeric,
  total_out    numeric,
  base_fee     numeric,
  transfer_in  numeric,
  transfer_out numeric,
  net          numeric,
  help_in      numeric,
  help_out     numeric
)
language sql
stable
security definer
set search_path = public
as $$
  with v as (
    select s.member_id, s.member_name, s.amount, s.direction, s.base_fee, s.transfer,
           0::numeric as help_in, 0::numeric as help_out
      from finance_visible_shares() s
    union all
    select h.to_member_id, h.to_member_name, 0, 'in', false, false, h.amount, 0
      from finance_help h
     where finance_can_view() and (finance_is_admin() or h.to_member_id = auth.uid())
    union all
    select h.from_member_id, h.from_member_name, 0, 'out', false, false, 0, h.amount
      from finance_help h
     where finance_can_view() and (finance_is_admin() or h.from_member_id = auth.uid())
  )
  select v.member_id,
         coalesce(max(m.name), max(v.member_name)),
         coalesce(sum(v.amount) filter (where v.direction = 'in' and not v.base_fee and not v.transfer), 0),
         coalesce(sum(v.amount) filter (where v.direction = 'out' and not v.base_fee and not v.transfer), 0),
         coalesce(sum(v.amount) filter (where v.base_fee), 0),
         coalesce(sum(v.amount) filter (where v.transfer and v.direction = 'in'), 0),
         coalesce(sum(v.amount) filter (where v.transfer and v.direction = 'out'), 0),
         coalesce(sum(case when v.direction = 'in' then v.amount else -v.amount end) filter (where not v.base_fee and not v.transfer), 0),
         coalesce(sum(v.help_in), 0),
         coalesce(sum(v.help_out), 0)
    from v
    left join finance_members() m on m.id = v.member_id
   group by v.member_id, case when v.member_id is null then v.member_name end
   order by lower(coalesce(max(m.name), max(v.member_name)))
$$;

/** Each member's money in and out per month, base fees and transfers aside — for the dashboard's chart. */
create or replace function public.finance_member_months()
returns table (
  member_id   uuid,
  member_name text,
  period      date,
  total_in    numeric,
  total_out   numeric
)
language sql
stable
security definer
set search_path = public
as $$
  select v.member_id,
         coalesce(max(m.name), max(v.member_name)),
         finance_period(v.occurred_on),
         coalesce(sum(v.amount) filter (where v.direction = 'in'), 0),
         coalesce(sum(v.amount) filter (where v.direction = 'out'), 0)
    from finance_visible_shares() v
    left join finance_members() m on m.id = v.member_id
   where not v.base_fee and not v.transfer
   group by v.member_id, case when v.member_id is null then v.member_name end, finance_period(v.occurred_on)
$$;

/**
 * Every member's reported earnings by month: what they earned (in − out,
 * base fees and transfers aside), plus the help they got, less the help they
 * gave. Every member's, to anyone with access — the one figure members see
 * of each other. What lies behind it — the real earnings and the help — is
 * there for an admin and for the member's own rows; for anyone else it is
 * null, so a member's real earnings stay their own.
 */
drop function if exists public.finance_report_months();
create function public.finance_report_months()
returns table (
  member_id   uuid,
  member_name text,
  period      date,
  reported    numeric,
  earned      numeric,
  help_in     numeric,
  help_out    numeric
)
language sql
stable
security definer
set search_path = public
as $$
  with moves as (
    select s.member_id, s.member_name, finance_period(t.occurred_on) as period,
           case when t.direction = 'in' then s.amount else -s.amount end as earned,
           0::numeric as help_in, 0::numeric as help_out
      from finance_share s
      join finance_transaction t on t.id = s.transaction_id
     where not t.base_fee and not t.transfer
    union all
    select h.to_member_id, h.to_member_name, finance_period(h.occurred_on), 0, h.amount, 0 from finance_help h
    union all
    select h.from_member_id, h.from_member_name, finance_period(h.occurred_on), 0, 0, h.amount from finance_help h
  ),
  totals as (
    select m.member_id,
           coalesce(max(u.name), max(m.member_name)) as member_name,
           m.period,
           sum(m.earned) as earned,
           sum(m.help_in) as help_in,
           sum(m.help_out) as help_out
      from moves m
      left join member u on u.id = m.member_id
     group by m.member_id, case when m.member_id is null then m.member_name end, m.period
  )
  select t.member_id, t.member_name, t.period,
         t.earned + t.help_in - t.help_out,
         case when finance_is_admin() or t.member_id = auth.uid() then t.earned end,
         case when finance_is_admin() or t.member_id = auth.uid() then t.help_in end,
         case when finance_is_admin() or t.member_id = auth.uid() then t.help_out end
    from totals t
   where finance_can_view()
$$;

/**
 * The caller's own transactions between two dates, as their share: the date,
 * in or out, base fee or transfer or neither, why, who recorded it, their
 * part, and how many it was split between — never the whole amount or anyone
 * else's part. For a member's own view; an admin reads the tables themselves.
 */
drop function if exists public.finance_my_shares(date, date);
create function public.finance_my_shares(p_from date, p_to date)
returns table (
  transaction_id  uuid,
  occurred_on     date,
  direction       text,
  base_fee        boolean,
  transfer        boolean,
  reason          text,
  created_by_name text,
  created_at      timestamptz,
  share_id        uuid,
  member_id       uuid,
  member_name     text,
  amount          numeric,
  split           integer
)
language sql
stable
security definer
set search_path = public
as $$
  select t.id, t.occurred_on, t.direction, t.base_fee, t.transfer, t.reason, t.created_by_name, t.created_at,
         s.id, s.member_id, s.member_name, s.amount,
         (select count(*)::integer from finance_share x where x.transaction_id = t.id)
    from finance_share s
    join finance_transaction t on t.id = s.transaction_id
   where finance_can_view()
     and s.member_id = auth.uid()
     and t.occurred_on >= p_from
     and t.occurred_on < p_to
   order by t.occurred_on desc, t.created_at desc
$$;

/**
 * The wallet: where it starts, the balance then, all the money in and out
 * since — every transaction, transfers too, but not base fees, which are
 * kept out of what the wallet holds — and what it holds now. Up to `p_until` (not included) when given, for a month's closing
 * balance. No row until it's set, and none for anyone but an admin:
 * SECURITY INVOKER, so the policies on the wallet and the transactions decide.
 */
create or replace function public.finance_wallet(p_until date default null)
returns table (
  starts_on       date,
  opening_balance numeric,
  total_in        numeric,
  total_out       numeric,
  balance         numeric,
  updated_by_name text,
  updated_at      timestamptz
)
language sql
stable
security invoker
set search_path = public
as $$
  select w.starts_on,
         w.opening_balance,
         coalesce(sum(t.amount) filter (where t.direction = 'in'), 0),
         coalesce(sum(t.amount) filter (where t.direction = 'out'), 0),
         w.opening_balance + coalesce(sum(case when t.direction = 'in' then t.amount else -t.amount end), 0),
         w.updated_by_name,
         w.updated_at
    from finance_wallet w
    left join finance_transaction t
      on t.occurred_on >= w.starts_on
     and (p_until is null or t.occurred_on < p_until)
     and not t.base_fee
   where finance_is_admin()
   group by w.id
$$;

/**
 * What the wallet held right after each transaction between two dates, in
 * the order they happened: by date, then by when they were recorded — the
 * order the transactions page lists them in, newest first. A base fee leaves
 * it as it was, so its row shows the balance unchanged. Transactions from
 * before the wallet starts have none. Admins only.
 */
create or replace function public.finance_wallet_balances(p_from date, p_to date)
returns table (transaction_id uuid, balance numeric)
language sql
stable
security invoker
set search_path = public
as $$
  select r.id, r.balance
    from (
      select t.id,
             t.occurred_on,
             w.opening_balance
               + sum(case when t.base_fee then 0
                          when t.direction = 'in' then t.amount
                          else -t.amount end)
                   over (order by t.occurred_on, t.created_at, t.id) as balance
        from finance_transaction t
        join finance_wallet w on t.occurred_on >= w.starts_on
       where finance_is_admin()
    ) r
   where r.occurred_on >= p_from
     and r.occurred_on < p_to
$$;

-- ---------------------------------------------------------------------------
-- Grants
--
-- Tables: what each API role may attempt; the policies above decide what it
-- gets. Granted here by name rather than left to Supabase's defaults, which a
-- project can turn off (Data API → "automatically expose new tables"), and
-- an app with no table privileges fails with "permission denied" before a
-- policy is ever asked. Signed-in people go through RLS; the service role is
-- the Members page's; nobody signed out gets anything.
--
-- Functions: Supabase grants EXECUTE on new functions to anon by name;
-- nobody signed out has any business here, so each is revoked from anon and
-- public explicitly. finance_make_admin() is for the SQL editor only: no API
-- role may call it.
-- ---------------------------------------------------------------------------

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant usage on schema public to authenticated;
    grant select, insert, update, delete on member, finance_transaction, finance_share, finance_wallet, finance_help, finance_screenshot to authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant usage on schema public to service_role;
    grant select, insert, update, delete on member, finance_transaction, finance_share, finance_wallet, finance_help, finance_screenshot to service_role;
  end if;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on member, finance_transaction, finance_share, finance_wallet, finance_help, finance_screenshot from anon;
  end if;
end $$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.finance_is_admin()',
    'public.finance_can_view()',
    'public.finance_members()',
    'public.finance_my_name()',
    'public.finance_save_transaction(uuid, date, text, numeric, boolean, text, uuid[], boolean)',
    'public.finance_visible_shares()',
    'public.finance_month_totals()',
    'public.finance_member_totals()',
    'public.finance_member_months()',
    'public.finance_report_months()',
    'public.finance_save_help(uuid, date, uuid, uuid, numeric, text)',
    'public.finance_my_shares(date, date)',
    'public.finance_set_wallet(date, numeric)',
    'public.finance_wallet(date)',
    'public.finance_wallet_balances(date, date)'
  ] loop
    execute format('revoke all on function %s from public', fn);
    if exists (select 1 from pg_roles where rolname = 'anon') then
      execute format('revoke all on function %s from anon', fn);
    end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then
      execute format('grant execute on function %s to authenticated', fn);
    end if;
  end loop;

  execute 'revoke all on function public.finance_make_admin(text, text) from public';
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on function public.finance_make_admin(text, text) from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on function public.finance_make_admin(text, text) from authenticated';
  end if;
end $$;
