-- Turno — online rooms
-- Run once in Supabase → SQL Editor → New query → paste → Run. Safe to run again.
-- Also turn on: Authentication → Sign In / Providers → "Allow anonymous sign-ins".

-- 1) Atlas stays private: only your real logins (email + password) can read or write it,
--    never the anonymous players that Turno signs in.
do $$
declare t text;
begin
  foreach t in array array['settings','profiles','suppliers','events','stock','lots','lot_shares','rent_log',
                           'money_entries','lot_overrides','holdings','goals','flight_plans'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop policy if exists "team access" on public.%I', t);
      execute format('create policy "team access" on public.%I for all to authenticated
        using (coalesce((auth.jwt()->>''is_anonymous'')::boolean, false) = false)
        with check (coalesce((auth.jwt()->>''is_anonymous'')::boolean, false) = false)', t);
    end if;
  end loop;
end $$;

-- 2) Turno tables
create table if not exists public.turno_rooms (
  code        text primary key,
  host        uuid not null default auth.uid(),
  max_players int  not null default 6 check (max_players between 2 and 6),
  status      text not null default 'lobby' check (status in ('lobby','playing','over')),
  state       jsonb,
  created_at  timestamptz default now(),
  updated_at  timestamptz default now()
);
create table if not exists public.turno_players (
  room      text not null references public.turno_rooms(code) on delete cascade,
  pid       text not null,
  name      text not null check (char_length(name) between 1 and 20),
  is_bot    boolean not null default false,
  seat      int not null default 0,
  joined_at timestamptz default now(),
  primary key (room, pid)
);
create table if not exists public.turno_hands (
  room       text not null references public.turno_rooms(code) on delete cascade,
  pid        text not null,
  cards      jsonb not null default '[]',
  updated_at timestamptz default now(),
  primary key (room, pid)
);
create table if not exists public.turno_moves (
  id         bigint generated always as identity primary key,
  room       text not null references public.turno_rooms(code) on delete cascade,
  pid        text not null,
  move       jsonb not null,
  created_at timestamptz default now()
);
create table if not exists public.turno_chat (
  id         bigint generated always as identity primary key,
  room       text not null references public.turno_rooms(code) on delete cascade,
  pid        text not null,
  name       text not null,
  text       text not null check (char_length(text) between 1 and 200),
  created_at timestamptz default now()
);
create index if not exists turno_moves_room on public.turno_moves(room);
create index if not exists turno_chat_room on public.turno_chat(room, id);

create or replace function public.turno_is_host(r text) returns boolean
  language sql stable security definer set search_path = public as
  $$ select exists (select 1 from public.turno_rooms where code = r and host = auth.uid()) $$;
create or replace function public.turno_is_member(r text) returns boolean
  language sql stable security definer set search_path = public as
  $$ select exists (select 1 from public.turno_players where room = r and pid = auth.uid()::text) $$;

alter table public.turno_rooms   enable row level security;
alter table public.turno_players enable row level security;
alter table public.turno_hands   enable row level security;
alter table public.turno_moves   enable row level security;
alter table public.turno_chat    enable row level security;

-- rooms: anyone signed in can look a room up by code; only its host changes it
drop policy if exists "turno rooms read"   on public.turno_rooms;
drop policy if exists "turno rooms create" on public.turno_rooms;
drop policy if exists "turno rooms update" on public.turno_rooms;
drop policy if exists "turno rooms delete" on public.turno_rooms;
create policy "turno rooms read"   on public.turno_rooms for select to authenticated using (true);
create policy "turno rooms create" on public.turno_rooms for insert to authenticated with check (host = auth.uid());
create policy "turno rooms update" on public.turno_rooms for update to authenticated using (host = auth.uid()) with check (host = auth.uid());
create policy "turno rooms delete" on public.turno_rooms for delete to authenticated using (host = auth.uid());

-- players: you add yourself; the host adds bots and can remove anyone
drop policy if exists "turno players read"   on public.turno_players;
drop policy if exists "turno players join"   on public.turno_players;
drop policy if exists "turno players update" on public.turno_players;
drop policy if exists "turno players leave"  on public.turno_players;
create policy "turno players read"   on public.turno_players for select to authenticated using (true);
create policy "turno players join"   on public.turno_players for insert to authenticated
  with check ((pid = auth.uid()::text and not is_bot) or (is_bot and public.turno_is_host(room)));
create policy "turno players update" on public.turno_players for update to authenticated
  using (pid = auth.uid()::text or public.turno_is_host(room));
create policy "turno players leave"  on public.turno_players for delete to authenticated
  using (pid = auth.uid()::text or public.turno_is_host(room));

-- hands: you only ever see your own cards; the host's browser deals them
drop policy if exists "turno hands read"  on public.turno_hands;
drop policy if exists "turno hands write" on public.turno_hands;
create policy "turno hands read"  on public.turno_hands for select to authenticated
  using (pid = auth.uid()::text or public.turno_is_host(room));
create policy "turno hands write" on public.turno_hands for all to authenticated
  using (public.turno_is_host(room)) with check (public.turno_is_host(room));

-- moves: players send their own moves; the host reads them
drop policy if exists "turno moves send" on public.turno_moves;
drop policy if exists "turno moves read" on public.turno_moves;
create policy "turno moves send" on public.turno_moves for insert to authenticated
  with check (pid = auth.uid()::text and public.turno_is_member(room));
create policy "turno moves read" on public.turno_moves for select to authenticated
  using (public.turno_is_host(room) or pid = auth.uid()::text);

-- chat: players in the room
drop policy if exists "turno chat send" on public.turno_chat;
drop policy if exists "turno chat read" on public.turno_chat;
create policy "turno chat send" on public.turno_chat for insert to authenticated
  with check (pid = auth.uid()::text and public.turno_is_member(room));
create policy "turno chat read" on public.turno_chat for select to authenticated
  using (public.turno_is_member(room));

revoke all on public.turno_rooms, public.turno_players, public.turno_hands, public.turno_moves, public.turno_chat from anon;
grant select, insert, update, delete on public.turno_rooms, public.turno_players, public.turno_hands, public.turno_moves, public.turno_chat to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on function public.turno_is_host(text), public.turno_is_member(text) to authenticated;

-- 3) live updates
do $$
declare t text;
begin
  foreach t in array array['turno_rooms','turno_players','turno_hands','turno_moves','turno_chat'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;

notify pgrst, 'reload schema';
