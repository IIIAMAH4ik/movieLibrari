-- Запустить в SQL Editor для проверки. Ничего не изменяет.
-- job active=true означает, что расписание создано.
select jobid, jobname, schedule, active
from cron.job
where jobname = 'cinestats-tmdb-refresh-v1';

-- История состояний работы. Для полной проверки смотрите не только Cron:
-- успешный enqueue означает, что HTTP-запрос поставлен в очередь, а не обработан.
select
  count(*) as total_tmdb_cards,
  count(s.last_success_at) as refreshed_at_least_once,
  count(*) filter (
    where s.last_success_at is not null
      and s.last_success_at > now() - interval '90 days'
  ) as fresh,
  count(*) filter (
    where s.last_success_at is null
       or s.last_success_at <= now() - interval '90 days'
  ) as pending,
  count(*) filter (where s.last_error is not null) as retrying_with_error,
  count(*) filter (
    where s.last_success_at is not null
      and s.last_success_at <= now() - interval '6 months'
  ) as older_than_six_months,
  max(s.last_success_at) as latest_success
from public.cinestats_tmdb_refresh_sources() c
left join public.catalog_refresh_state s
  on s.media_id = c.media_id and s.tmdb_key = c.tmdb_key;

-- Ошибки отдельных карточек (пустой результат — ошибок нет).
select m.title, s.tmdb_key, s.last_error, s.attempts,
       s.last_success_at, s.last_attempt_at, s.next_attempt_at
from public.catalog_refresh_state s
join public.media_catalog m on m.id = s.media_id
where s.last_error is not null
order by s.last_attempt_at desc
limit 50;
