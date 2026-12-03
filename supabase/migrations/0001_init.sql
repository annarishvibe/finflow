-- FinFlow · начальная схема базы данных (PostgreSQL / Supabase)
-- Выполнить в Supabase SQL Editor один раз.
-- Разработчик Аришина А.А.

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  display_name text not null default '',
  theme text not null default 'light' check (theme in ('light', 'dark')),
  ai_mode text not null default 'local' check (ai_mode in ('local', 'remote')),
  ai_base_url text not null default 'https://api.openai.com/v1',
  ai_model text not null default 'gpt-4o-mini',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.profiles is 'Профиль и настройки пользователя FinFlow';

create table if not exists public.operations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  type text not null check (type in ('expense', 'income')),
  amount numeric(14,2) not null check (amount > 0 and amount <= 100000000000),
  category text not null,
  op_date date not null,
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists operations_user_date_idx
  on public.operations (user_id, op_date desc, created_at desc);

comment on table public.operations is 'Доходы и расходы пользователя FinFlow';

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  created_at timestamptz not null default now()
);

create index if not exists chat_messages_user_created_idx
  on public.chat_messages (user_id, created_at);

comment on table public.chat_messages is 'История переписки с ИИ-советником FinFlow';

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name, email)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data ->> 'display_name', ''), split_part(coalesce(new.email, ''), '@', 1)),
    new.email
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

revoke all on function public.handle_new_user() from public;
revoke all on function public.handle_new_user() from anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists profiles_touch_updated_at on public.profiles;
create trigger profiles_touch_updated_at
  before update on public.profiles
  for each row execute function public.touch_updated_at();

drop trigger if exists operations_touch_updated_at on public.operations;
create trigger operations_touch_updated_at
  before update on public.operations
  for each row execute function public.touch_updated_at();

alter table public.profiles enable row level security;
alter table public.operations enable row level security;
alter table public.chat_messages enable row level security;

drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own on public.profiles
  for select to authenticated using (auth.uid() = id);

drop policy if exists profiles_insert_own on public.profiles;
create policy profiles_insert_own on public.profiles
  for insert to authenticated with check (auth.uid() = id);

drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles
  for update to authenticated using (auth.uid() = id) with check (auth.uid() = id);

drop policy if exists operations_select_own on public.operations;
create policy operations_select_own on public.operations
  for select to authenticated using (auth.uid() = user_id);

drop policy if exists operations_insert_own on public.operations;
create policy operations_insert_own on public.operations
  for insert to authenticated with check (auth.uid() = user_id);

drop policy if exists operations_update_own on public.operations;
create policy operations_update_own on public.operations
  for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists operations_delete_own on public.operations;
create policy operations_delete_own on public.operations
  for delete to authenticated using (auth.uid() = user_id);

drop policy if exists chat_select_own on public.chat_messages;
create policy chat_select_own on public.chat_messages
  for select to authenticated using (auth.uid() = user_id);

drop policy if exists chat_insert_own on public.chat_messages;
create policy chat_insert_own on public.chat_messages
  for insert to authenticated with check (auth.uid() = user_id);

drop policy if exists chat_update_own on public.chat_messages;
create policy chat_update_own on public.chat_messages
  for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists chat_delete_own on public.chat_messages;
create policy chat_delete_own on public.chat_messages
  for delete to authenticated using (auth.uid() = user_id);

grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on public.profiles to authenticated;
grant select, insert, update, delete on public.operations to authenticated;
grant select, insert, update, delete on public.chat_messages to authenticated;
