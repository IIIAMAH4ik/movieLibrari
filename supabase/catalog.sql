-- CineStats: расширение общего каталога. Выполнить один раз в SQL Editor.
-- Не удаляет существующие фильмы, пользователей и оценки.
begin;

create table if not exists public.catalog_aliases (
  alias_key text primary key,
  media_id uuid not null references public.media_catalog(id) on delete cascade
);
create index if not exists catalog_aliases_media_idx on public.catalog_aliases(media_id);
alter table public.catalog_aliases enable row level security;
revoke all on public.catalog_aliases from anon, authenticated;
grant select, insert, update, delete on public.catalog_aliases to service_role;

-- Единый поиск независимо от источника записи.
create or replace function public.search_media_catalog(p_query text default '', p_limit integer default 30)
returns setof public.media_catalog
language sql stable security invoker set search_path = ''
as $$
  with terms as (
    select lower(translate(trim(coalesce(p_query, '')), 'Ёё', 'Ее')) as q
  )
  select m.*
  from public.media_catalog m cross join terms t
  where strpos(lower(translate(m.title, 'Ёё', 'Ее')), t.q) > 0
  order by
    case
      when lower(translate(m.title, 'Ёё', 'Ее')) = t.q then 0
      when strpos(lower(translate(m.title, 'Ёё', 'Ее')), t.q) = 1 then 1
      else 2
    end,
    m.title, m.year nulls last, m.id
  limit greatest(1, least(coalesce(p_limit, 30), 60));
$$;
revoke all on function public.search_media_catalog(text, integer) from public, anon;
grant execute on function public.search_media_catalog(text, integer) to authenticated, service_role;

-- Доверенный импорт данных TMDB. Вызывается только серверной Edge Function.
-- Существующие ID не меняются: оценки и записи семьи остаются на месте.
create or replace function public.merge_tmdb_catalog(p_items jsonb)
returns integer
language plpgsql security invoker set search_path = ''
as $$
declare
  r record;
  target uuid;
  candidates integer;
  processed integer := 0;
begin
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) > 100 then
    raise exception 'Expected an array of up to 100 records';
  end if;

  -- Не создаём две карточки одновременно для одной позиции.
  perform pg_advisory_xact_lock(hashtextextended('cinestats.tmdb.merge', 0));

  for r in
    select * from jsonb_to_recordset(p_items) as x(
      catalog_key text, title text, type text, year int, poster text,
      genres text[], runtime int, overview text, creator text
    )
  loop
    if r.type is null or r.type not in ('movie', 'tv')
       or r.catalog_key is null
       or r.catalog_key !~ ('^tmdb:' || r.type || ':[1-9][0-9]*$')
       or nullif(trim(r.title), '') is null then
      raise exception 'Invalid TMDB record';
    end if;
    target := null;

    select a.media_id into target
    from public.catalog_aliases a where a.alias_key = r.catalog_key;

    if target is null then
      select m.id into target from public.media_catalog m where m.catalog_key = r.catalog_key;
    end if;

    -- Переиспользуем ранее импортированную карточку только при однозначном совпадении
    -- названия, типа и года, и если ей ещё не соответствует другой TMDB ID.
    if target is null and r.year is not null then
      select count(*) into candidates
      from public.media_catalog m
      where m.type = r.type and m.year = r.year
        and lower(translate(trim(m.title), 'Ёё', 'Ее')) = lower(translate(trim(r.title), 'Ёё', 'Ее'))
        and m.catalog_key not like 'tmdb:%'
        and not exists (
          select 1 from public.catalog_aliases a where a.media_id = m.id and a.alias_key <> r.catalog_key
        );
      if candidates = 1 then
        select m.id into target
        from public.media_catalog m
        where m.type = r.type and m.year = r.year
          and lower(translate(trim(m.title), 'Ёё', 'Ее')) = lower(translate(trim(r.title), 'Ёё', 'Ее'))
          and m.catalog_key not like 'tmdb:%'
          and not exists (
            select 1 from public.catalog_aliases a where a.media_id = m.id and a.alias_key <> r.catalog_key
          );
      end if;
    end if;

    if target is null then
      insert into public.media_catalog(catalog_key, title, type, year, poster, genres, runtime, overview, creator)
      values (r.catalog_key, left(trim(r.title), 200), r.type, r.year, r.poster,
              coalesce(r.genres, '{}'), r.runtime, coalesce(r.overview, ''), coalesce(r.creator, ''))
      on conflict (catalog_key) do nothing;
      select m.id into target from public.media_catalog m where m.catalog_key = r.catalog_key;
    end if;

    insert into public.catalog_aliases(alias_key, media_id) values (r.catalog_key, target)
    on conflict (alias_key) do nothing;

    -- Дополняем только отсутствующие данные; уже поставленные постеры сохраняем.
    update public.media_catalog m
      set poster = coalesce(nullif(btrim(m.poster), ''), r.poster),
          genres = case when cardinality(m.genres) = 0 then coalesce(r.genres, '{}') else m.genres end,
          runtime = coalesce(m.runtime, r.runtime),
          overview = coalesce(nullif(trim(m.overview), ''), r.overview, ''),
          creator = coalesce(nullif(trim(m.creator), ''), r.creator, '')
    where m.id = target;
    processed := processed + 1;
  end loop;
  return processed;
end;
$$;
revoke all on function public.merge_tmdb_catalog(jsonb) from public, anon, authenticated;
grant execute on function public.merge_tmdb_catalog(jsonb) to service_role;
grant select, insert, update on public.media_catalog to service_role;
-- Ограничение внешних запросов на один аккаунт (30 в минуту).
create table if not exists public.catalog_rate_limits (
  user_id uuid primary key references auth.users(id) on delete cascade,
  window_started timestamptz not null,
  requests integer not null
);
alter table public.catalog_rate_limits enable row level security;
revoke all on public.catalog_rate_limits from anon, authenticated;
grant select, insert, update on public.catalog_rate_limits to service_role;

create or replace function public.consume_catalog_request(p_user uuid)
returns boolean language plpgsql security invoker set search_path = ''
as $$
declare n integer;
begin
  insert into public.catalog_rate_limits(user_id, window_started, requests)
  values (p_user, now(), 1)
  on conflict (user_id) do update
    set window_started = case when public.catalog_rate_limits.window_started <= now() - interval '1 minute'
                              then now() else public.catalog_rate_limits.window_started end,
        requests = case when public.catalog_rate_limits.window_started <= now() - interval '1 minute'
                        then 1 else least(public.catalog_rate_limits.requests + 1, 31) end
  returning requests into n;
  return n <= 30;
end;
$$;
revoke all on function public.consume_catalog_request(uuid) from public, anon, authenticated;
grant execute on function public.consume_catalog_request(uuid) to service_role;
commit;
