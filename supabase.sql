-- Run once in Supabase > SQL Editor.
create table public.splitty_data (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.splitty_data enable row level security;
create policy "own row: read" on public.splitty_data for select to authenticated using ((select auth.uid()) = user_id);
create policy "own row: add" on public.splitty_data for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "own row: change" on public.splitty_data for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
revoke all on public.splitty_data from anon;
grant select, insert, update on public.splitty_data to authenticated;
