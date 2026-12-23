import { PGlite } from '@electric-sql/pglite'
import fs from 'node:fs'
import assert from 'node:assert/strict'

const db = new PGlite()
await db.exec(`
  create role anon; create role authenticated; create role service_role bypassrls;
  create schema auth;
  create table auth.users(id uuid primary key, raw_user_meta_data jsonb default '{}'::jsonb);
  create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
  create schema vault;
  create table vault.secrets(id uuid primary key default gen_random_uuid(), name text unique, secret text);
  create view vault.decrypted_secrets as select id,name,secret as decrypted_secret from vault.secrets;
  create function vault.create_secret(p_secret text,p_name text,p_desc text) returns uuid
    language sql as $$insert into vault.secrets(name,secret) values(p_name,p_secret) returning id$$;
  create schema cron;
  create table cron.job(jobid bigint generated always as identity,jobname text unique,schedule text,command text);
  create function cron.schedule(n text,s text,c text) returns bigint language sql as $$
    insert into cron.job(jobname,schedule,command) values(n,s,c)
    on conflict(jobname) do update set schedule=excluded.schedule,command=excluded.command returning jobid
  $$;
  create schema net;
  create table net.queue(id bigint generated always as identity,url text,headers jsonb,body jsonb,timeout integer);
  create function net.http_post(url text,body jsonb default '{}'::jsonb,params jsonb default '{}'::jsonb,
    headers jsonb default '{}'::jsonb,timeout_milliseconds integer default 2000)
    returns bigint language sql as $$
    insert into net.queue(url,headers,body,timeout) values(url,headers,body,timeout_milliseconds) returning id
  $$;
`)
const read = path => fs.readFileSync(new URL('../supabase/'+path,import.meta.url),'utf8')
await db.exec(read('schema.sql').replace(/^create extension if not exists pgcrypto;\s*$/m,''))
await db.exec(read('catalog.sql'))
const migration=read('catalog-refresh.sql').replace(/^create extension .*;\s*$/gm,'')
const inserted=await db.query(`
  insert into public.media_catalog(catalog_key,title,type,year,poster,genres,runtime,overview,creator)
  values
  ('tmdb:movie:123','Старый фильм','movie',2000,'old.jpg',array['Драма'],95,'старое описание','Старый'),
  ('tmdb:tv:234','Сериал','tv',2010,null,array['Комедия'],20,'описание','Автор'),
  ('manual:movie:film','Ручной фильм','movie',2001,null,'{}',null,'',''),
  ('kinopoisk:movie:42','Старая привязанная карточка','movie',2002,null,'{}',null,'',''),
  ('kinopoisk:movie:43','Неоднозначная карточка','movie',2003,null,'{}',null,'','')
  returning id,catalog_key
`)
const ids=Object.fromEntries(inserted.rows.map(r=>[r.catalog_key,r.id]))
const movie=ids['tmdb:movie:123'],tv=ids['tmdb:tv:234'],old=ids['kinopoisk:movie:42']
await db.query("insert into public.catalog_aliases values ('tmdb:movie:345',$1),('tmdb:movie:456',$2),('tmdb:movie:457',$2)",[old,ids['kinopoisk:movie:43']])
const user='00000000-0000-4000-8000-000000000001'
await db.query("insert into auth.users(id,raw_user_meta_data) values($1,'{\"display_name\":\"Тест\"}')",[user])
await db.query("insert into public.entries(user_id,media_id,status,rating,watched_date,review,favorite) values($1,$2,'watched',9,'2024-05-01','моя рецензия',true)",[user,movie])
const before=(await db.query("select * from public.entries")).rows
await db.exec(migration)
const q=async (sql,params=[]) => (await db.query(sql,params)).rows
const secret=(await q("select secret from vault.secrets where name='cinestats_catalog_refresh_token_v1'"))[0].secret
assert.match(secret,/^[0-9a-f]{64}$/)
assert.equal((await q("select * from cron.job")).length,1)
assert.equal((await q("select * from net.queue")).length,1)
assert.equal((await q("select public.cinestats_verify_refresh_token($1) as ok",[secret]))[0].ok,true)
assert.equal((await q("select public.cinestats_verify_refresh_token($1) as ok",['0'.repeat(64)]))[0].ok,false)
for(const role of ['anon','authenticated']) {
 assert.equal((await q("select has_function_privilege($1,'public.cinestats_claim_catalog_refresh(integer)','execute') as ok",[role]))[0].ok,false)
 assert.equal((await q("select has_function_privilege($1,'public.cinestats_verify_refresh_token(text)','execute') as ok",[role]))[0].ok,false)
 assert.equal((await q("select has_function_privilege($1,'public.cinestats_queue_catalog_refresh()','execute') as ok",[role]))[0].ok,false)
 assert.equal((await q("select has_table_privilege($1,'public.catalog_refresh_state','select') as ok",[role]))[0].ok,false)
}
assert.equal((await q("select has_function_privilege('service_role','public.cinestats_finish_catalog_refresh(uuid,text,uuid,jsonb,text)','execute') as ok"))[0].ok,true)
await db.exec('set role service_role;')
const claims=await q("select * from public.cinestats_claim_catalog_refresh(20)")
assert.equal(claims.length,3)
assert.deepEqual(new Set(claims.map(r=>r.tmdb_key)),new Set(['tmdb:movie:123','tmdb:tv:234','tmdb:movie:345']))
assert.equal((await q("select * from public.cinestats_claim_catalog_refresh(20)")).length,0,'no overlapping claims')
const one=claims.find(r=>r.media_id===movie)
const item={catalog_key:one.tmdb_key,type:'movie',title:'Новое название',year:2001,poster:null,genres:['Комедия','Приключения'],runtime:100,overview:'',creator:'Новый'}
const oldLease='00000000-0000-4000-8000-000000000005'
assert.equal((await q("select public.cinestats_finish_catalog_refresh($1,$2,$3,$4,null) as ok",[movie,one.tmdb_key,oldLease,JSON.stringify(item)]))[0].ok,false)
assert.equal((await q("select public.cinestats_finish_catalog_refresh($1,$2,$3,$4,null) as ok",[movie,one.tmdb_key,one.lease_id,JSON.stringify(item)]))[0].ok,true)
const failed=claims.find(r=>r.media_id===tv)
assert.equal((await q("select public.cinestats_finish_catalog_refresh($1,$2,$3,null,'TMDB_HTTP_429') as ok",[tv,failed.tmdb_key,failed.lease_id]))[0].ok,true)
const aliased=claims.find(r=>r.media_id===old)
assert.equal((await q("select public.cinestats_finish_catalog_refresh($1,$2,$3,$4,null) as ok",[old,aliased.tmdb_key,aliased.lease_id,JSON.stringify({...item,catalog_key:aliased.tmdb_key,title:'Обновлённая привязанная'})]))[0].ok,true)
await db.exec('reset role;')
const after=await q('select * from public.entries')
assert.deepEqual(after,before,'personal entries unchanged exactly')
let m=(await q('select * from public.media_catalog where id=$1',[movie]))[0]
assert.equal(m.catalog_key,'tmdb:movie:123');assert.equal(m.title,'Новое название');assert.equal(m.poster,null);assert.equal(m.overview,'');assert.deepEqual(m.genres,['Комедия','Приключения'])
const t=(await q('select * from public.media_catalog where id=$1',[tv]))[0]
assert.equal(t.title,'Сериал');assert.equal(t.overview,'описание')
assert.equal((await q('select catalog_key from public.media_catalog where id=$1',[old]))[0].catalog_key,'kinopoisk:movie:42')
let state=(await q("select *, round(extract(epoch from (next_attempt_at-last_success_at))/86400)::int as due_days from public.catalog_refresh_state where media_id=$1",[movie]))[0]
assert.equal(state.due_days,90)
assert.equal((await q('select last_error from public.catalog_refresh_state where media_id=$1',[tv]))[0].last_error,'TMDB_HTTP_429')
assert.equal((await q('select public.cinestats_queue_catalog_refresh() as req'))[0].req,null,'no due work: no HTTP call')
await db.exec(migration)
assert.equal((await q('select * from cron.job')).length,1)
assert.equal((await q('select * from vault.secrets')).length,1)
assert.equal((await q('select secret from vault.secrets'))[0].secret,secret)
assert.deepEqual((await q('select last_success_at from public.catalog_refresh_state where media_id=$1',[movie]))[0].last_success_at,state.last_success_at)
await db.exec(`insert into public.media_catalog(catalog_key,title,type) select 'tmdb:movie:'||i,'Film '||i,'movie' from generate_series(10000,10024) i;`)
const batch=await q("select * from public.cinestats_claim_catalog_refresh(100)")
assert.equal(batch.length,20)
const rest=await q("select * from public.cinestats_claim_catalog_refresh(100)")
assert.equal(rest.length,5)
assert.equal(new Set([...batch,...rest].map(c=>c.media_id)).size,25)
await db.exec("update public.catalog_refresh_state set lease_until=now()-interval '1 minute' where media_id in (select media_id from public.catalog_refresh_state where lease_id is not null limit 1);")
assert.equal((await q("select * from public.cinestats_claim_catalog_refresh(20)")).length,1,'expired lease is reclaimable')
console.log('PASS SQL: schedule, vault secret, permissions, source matching, exclusive leases, refresh, 90-day interval, retry, no personal data changes, idempotency, batch cap, expired lease recovery.')
await db.close()
