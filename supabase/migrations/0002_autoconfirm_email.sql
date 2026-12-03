-- Автоматическое подтверждение email при регистрации.
-- Встроенная почта Supabase ограничена и письма часто не доходят,
-- поэтому учебный проект подтверждает адрес сразу, а приложение
-- выполняет вход после регистрации. Пароль и вход по email работают как обычно.

create or replace function public.finflow_autoconfirm_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.email_confirmed_at is null then
    new.email_confirmed_at := now();
  end if;
  return new;
end;
$$;

revoke all on function public.finflow_autoconfirm_email() from public;
revoke all on function public.finflow_autoconfirm_email() from anon, authenticated;

drop trigger if exists finflow_autoconfirm_email on auth.users;
create trigger finflow_autoconfirm_email
before insert on auth.users
for each row execute function public.finflow_autoconfirm_email();
