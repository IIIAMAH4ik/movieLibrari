-- CineStats: регулярное обновление метаданных TMDB.
-- Выполнить в SQL Editor существующего проекта ПОСЛЕ развёртывания catalog-refresh.
-- Повторный запуск безопасен. Оценки, профили, записи просмотров и UUID не удаляются.
begin;

-- Расширения Supabase для периодических HTTP-вызовов и хранения секрета.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;
create schema if not exists vault;
create extension if not exists supabase_vault with schema vault;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

-- Секрет создаётся в БД и не выводится в ответ SQL, исходники или настройки сайта.
do $$
begin
  if not exists (
    select 1 from vault.secrets where name = 'cinestats_catalog_refresh_token_v1'
  ) then
    perform vault.create_secret(
      replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
      'cinestats_catalog_refresh_token_v1',
      'CineStats scheduled catalog-refresh authentication'
    );
  end if;
end;
$$;

-- В отдельной закрытой таблице храним состояние каждого обновления.
-- Первое успешное обновление устанавливает фактическую дату получения данных.
create table if not exists public.catalog_refresh_state (
  media_id uuid primary key references public.media_catalog(id) on delete cascade,
  tmdb_key text not null,
  last_success_at timestamptz,
  last_attempt_at timestamptz,
  next_attempt_at timestamptz not null default now(),
  attempts integer not null default 0,
  last_error text,
  lease_id uuid,
  lease_until timestamptz
);
alter table public.catalog_refresh_state enable row level security;
revoke all on public.catalog_refresh_state from public, anon, authenticated;
grant select, insert, update on public.catalog_refresh_state to service_role;
create index if not exists catalog_refresh_due_idx
  on public.catalog_refresh_state(next_attempt_at);

-- Список канонических TMDB-карточек. Старые записи с единственной подтверждённой
-- TMDB-привязкой тоже обновляются. Неизвестные и неоднозначные ID не угадываем.
create or replace function public.cinestats_tmdb_refresh_sources()
returns table(media_id uuid, tmdb_key text)
language sql stable security invoker set search_path = ''
as $$
  with unique_aliases as (
    select a.media_id, min(a.alias_key) as tmdb_key
    from public.catalog_aliases a
    where a.alias_key ~ '^tmdb:(movie|tv):[1-9][0-9]{0,11}$'
    group by a.media_id
    having count(*) = 1
  )
  select m.id,
    case
      when m.catalog_key ~ ('^tmdb:' || m.type || ':[1-9][0-9]{0,11}$') then m.catalog_key
      else a.tmdb_key
    end
  from public.media_catalog m
  left join unique_aliases a on a.media_id = m.id
    and a.tmdb_key ~ ('^tmdb:' || m.type || ':[1-9][0-9]{0,11}$')
  where m.catalog_key ~ ('^tmdb:' || m.type || ':[1-9][0-9]{0,11}$')
     or a.tmdb_key is not null;
$$;
revoke all on function public.cinestats_tmdb_refresh_sources() from public, anon, authenticated;
grant execute on function public.cinestats_tmdb_refresh_sources() to service_role;

-- Верификация секретного заголовка. Вызывать может исключительно Edge Function
-- с service_role; клиентский ключ и обычный JWT не дают доступ к этой функции.
create or replace function public.cinestats_verify_refresh_token(p_token text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    length(p_token) = 64
    and p_token ~ '^[0-9a-f]{64}$'
    and exists (
      select 1 from vault.decrypted_secrets v
      where v.name = 'cinestats_catalog_refresh_token_v1'
        and v.decrypted_secret = p_token
    ), false
  );
$$;
revoke all on function public.cinestats_verify_refresh_token(text) from public, anon, authenticated;
grant execute on function public.cinestats_verify_refresh_token(text) to service_role;

-- Взять ограниченную порцию просроченных карточек.
-- Аренда строки защищает от одновременного запуска двух обработчиков.
create or replace function public.cinestats_claim_catalog_refresh(p_limit integer default 20)
returns table(media_id uuid, tmdb_key text, lease_id uuid)
language plpgsql security invoker set search_path = ''
as $$
begin
  insert into public.catalog_refresh_state as s(media_id, tmdb_key)
  select c.media_id, c.tmdb_key
  from public.cinestats_tmdb_refresh_sources() c
  on conflict on constraint catalog_refresh_state_pkey do update
    set tmdb_key = excluded.tmdb_key,
        last_success_at = null,
        last_attempt_at = null,
        next_attempt_at = now(),
        attempts = 0,
        last_error = null,
        lease_id = null,
        lease_until = null
    where s.tmdb_key is distinct from excluded.tmdb_key;

  return query
  with due as (
    select s.media_id
    from public.catalog_refresh_state s
    join public.cinestats_tmdb_refresh_sources() c
      on c.media_id = s.media_id and c.tmdb_key = s.tmdb_key
    where s.next_attempt_at <= now()
      and (s.lease_until is null or s.lease_until <= now())
    order by s.next_attempt_at, s.media_id
    limit greatest(1, least(coalesce(p_limit, 20), 20))
    for update of s skip locked
  )
  update public.catalog_refresh_state s
    set lease_id = gen_random_uuid(),
        lease_until = now() + interval '10 minutes',
        last_attempt_at = now(),
        attempts = least(s.attempts + 1, 1000)
  from due d
  where s.media_id = d.media_id
  returning s.media_id, s.tmdb_key, s.lease_id;
end;
$$;
revoke all on function public.cinestats_claim_catalog_refresh(integer) from public, anon, authenticated;
grant execute on function public.cinestats_claim_catalog_refresh(integer) to service_role;

-- Сохранить результат по тому же UUID. Ошибки сохраняют прежние метаданные.
-- Успех полностью заменяет кеш TMDB (включая поля, которые теперь пусты).
-- Таблица entries вообще не затрагивается.
create or replace function public.cinestats_finish_catalog_refresh(
  p_media_id uuid,
  p_tmdb_key text,
  p_lease_id uuid,
  p_item jsonb default null,
  p_error text default null
)
returns boolean
language plpgsql security invoker set search_path = ''
as $$
declare
  changed int;
  item_type text;
begin
  if not exists (
    select 1 from public.catalog_refresh_state s
    where s.media_id = p_media_id
      and s.tmdb_key = p_tmdb_key
      and s.lease_id = p_lease_id
      and s.lease_until > now()
    for update
  ) then
    return false;
  end if;

  if p_error is not null then
    -- Удалённая у TMDB карточка: повторная проверка через неделю.
    -- Временные/сетевые ошибки: следующая порция планировщика.
    update public.catalog_refresh_state s
    set last_error = left(p_error, 100),
        next_attempt_at = now() + case
          when p_error = 'TMDB_HTTP_404' then interval '7 days'
          when p_error = 'TMDB_HTTP_401' or p_error = 'TMDB_HTTP_403' then interval '1 day'
          else interval '5 hours'
        end,
        lease_id = null, lease_until = null
    where s.media_id = p_media_id and s.lease_id = p_lease_id;
    return true;
  end if;

  -- Не обновляем запись, если за это время её источник изменился.
  if not exists (
    select 1 from public.cinestats_tmdb_refresh_sources() c
    where c.media_id = p_media_id and c.tmdb_key = p_tmdb_key
  ) then
    return false;
  end if;

  item_type := split_part(p_tmdb_key, ':', 2);
  if jsonb_typeof(p_item) is distinct from 'object'
     or (p_item->>'catalog_key') is distinct from p_tmdb_key
     or (p_item->>'type') is distinct from item_type
     or nullif(btrim(p_item->>'title'), '') is null
     or not (p_item ?& array['year', 'poster', 'genres', 'runtime', 'overview', 'creator'])
     or jsonb_typeof(p_item->'genres') is distinct from 'array'
     or jsonb_typeof(p_item->'overview') is distinct from 'string'
     or jsonb_typeof(p_item->'creator') is distinct from 'string'
     or ((p_item->>'poster') is not null
         and (p_item->>'poster') !~ '^https://image\.tmdb\.org/t/p/w500/[A-Za-z0-9_.-]+$')
  then
    raise exception 'Invalid refresh metadata';
  end if;

  update public.media_catalog m
    set title = left(btrim(p_item->>'title'), 200),
        year = (p_item->>'year')::int,
        poster = p_item->>'poster',
        genres = array(select jsonb_array_elements_text(p_item->'genres')),
        runtime = (p_item->>'runtime')::int,
        overview = p_item->>'overview',
        creator = p_item->>'creator'
  where m.id = p_media_id and m.type = item_type;

  get diagnostics changed = row_count;
  if changed <> 1 then
    return false;
  end if;

  update public.catalog_refresh_state s
    set last_success_at = now(),
        next_attempt_at = now() + interval '90 days',
        attempts = 0, last_error = null,
        lease_id = null, lease_until = null
  where s.media_id = p_media_id and s.lease_id = p_lease_id;
  return true;
end;
$$;
revoke all on function public.cinestats_finish_catalog_refresh(uuid,text,uuid,jsonb,text) from public, anon, authenticated;
grant execute on function public.cinestats_finish_catalog_refresh(uuid,text,uuid,jsonb,text) to service_role;

-- Вызывается только ролью postgres через Cron/SQL Editor.
-- При отсутствии работы не тратит вызов Edge Function.
create or replace function public.cinestats_queue_catalog_refresh()
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  request_id bigint;
  refresh_token text;
begin
  if not exists (
    select 1
    from public.cinestats_tmdb_refresh_sources() c
    left join public.catalog_refresh_state s on s.media_id = c.media_id
    where s.media_id is null
       or s.tmdb_key is distinct from c.tmdb_key
       or (s.next_attempt_at <= now() and (s.lease_until is null or s.lease_until <= now()))
  ) then
    return null;
  end if;

  select v.decrypted_secret into refresh_token
  from vault.decrypted_secrets v where v.name = 'cinestats_catalog_refresh_token_v1';

  if refresh_token is null then
    raise exception 'Refresh token missing from Vault';
  end if;

  select net.http_post(
    url := 'https://tidvuluuofljrkdtjhct.supabase.co/functions/v1/catalog-refresh',
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'x-catalog-refresh-token', refresh_token),
    body := '{}'::jsonb,
    timeout_milliseconds := 125000
  ) into request_id;
  return request_id;
end;
$$;
revoke all on function public.cinestats_queue_catalog_refresh() from public, anon, authenticated, service_role;

-- 03:15, 09:15, 15:15, 21:15 МСК (Cron работает в UTC).
-- По имени задачи повторный запуск SQL обновляет расписание, а не дублирует его.
select cron.schedule(
  'cinestats-tmdb-refresh-v1',
  '15 */6 * * *',
  'select public.cinestats_queue_catalog_refresh();'
) as cron_job_id;

-- Первый пакет отправляем сразу после фиксации транзакции.
select public.cinestats_queue_catalog_refresh() as first_request_id;

commit;
