import fs from 'node:fs'
import assert from 'node:assert/strict'
import ts from 'typescript'

const source = fs.readFileSync(new URL('../supabase/functions/catalog-refresh/index.ts',import.meta.url),'utf8').replace(/^import .*\n/,'')
const { outputText, diagnostics } = ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None},reportDiagnostics:true})
assert.equal(diagnostics?.filter(d=>d.category===ts.DiagnosticCategory.Error).length??0,0)
let handler, validToken=true, claims=[], rpcCalls=[], fetchCalls=[], finishCalls=[], writeFail=false, scenario='normal'
const token='a'.repeat(64)
const env={SUPABASE_URL:'https://example.invalid',SUPABASE_SERVICE_ROLE_KEY:'server-only',TMDB_READ_TOKEN:'tmdb-only'}
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const claim=(id,type='movie')=>({media_id:uuid(id),lease_id:uuid(id+10000),tmdb_key:'tmdb:'+type+':'+id})
const createClient=(url,key)=>{
 assert.equal(url,env.SUPABASE_URL);assert.equal(key,env.SUPABASE_SERVICE_ROLE_KEY)
 return {rpc:async(name,args)=>{
  rpcCalls.push(name)
  if(name==='cinestats_verify_refresh_token')return {data:validToken&&args.p_token===token,error:null}
  if(name==='cinestats_claim_catalog_refresh'){assert.equal(args.p_limit,20);return {data:claims,error:null}}
  if(name==='cinestats_finish_catalog_refresh'){finishCalls.push(args);return {data:!writeFail,error:null}}
  throw new Error('unexpected RPC '+name)
 }}
}
const fakeFetch=async(url,options)=>{
 const parsed=new URL(String(url))
 assert.equal(parsed.origin,'https://api.themoviedb.org');assert.equal(parsed.searchParams.get('language'),'ru-RU');assert.equal(parsed.searchParams.get('append_to_response'),'credits')
 assert.equal(options.headers.Authorization,'Bearer tmdb-only')
 fetchCalls.push(parsed.pathname)
 const [, ,type,id]=parsed.pathname.split('/')
 if(scenario==='rate') return new Response('{}',{status:429})
 if(scenario==='missing') return new Response('{}',{status:404})
 const obj={id:scenario==='wrongId'?999999:Number(id),adult:false,genres:[{id:28,name:'Action'}],poster_path:null,overview:'',title:'Новая версия',release_date:'2001-01-01',runtime:95,credits:{crew:[{job:'Director',name:'Режиссёр'}]},name:'Новый сериал',first_air_date:'2015-01-01',episode_run_time:[42],created_by:[{name:'Автор'}]}
 if(scenario==='partial')delete obj.credits
 return Response.json(obj)
}
new Function('createClient','Deno','fetch',outputText)(createClient,{env:{get:k=>env[k]},serve:fn=>{handler=fn}},fakeFetch)
async function call(header=token,method='POST'){
 rpcCalls=[];fetchCalls=[];finishCalls=[]
 const headers=header?{'x-catalog-refresh-token':header}:{}
 const res=await handler(new Request('https://example.invalid',{method,headers}))
 return {status:res.status,body:await res.json()}
}
assert.equal((await call('')).status,401);assert.equal(rpcCalls.length,0);assert.equal(fetchCalls.length,0)
assert.equal((await call(token,'GET')).status,405)
validToken=false;assert.equal((await call()).status,401);assert.deepEqual(rpcCalls,['cinestats_verify_refresh_token']);assert.equal(fetchCalls.length,0)
validToken=true;claims=[];assert.deepEqual((await call()).body,{claimed:0,updated:0,failed:0,writeFailed:0})
claims=[claim(123),claim(234,'tv')];const good=await call();assert.equal(good.status,200);assert.equal(good.body.updated,2)
assert.equal(finishCalls[0].p_item.creator,'Режиссёр')
assert.equal(finishCalls[0].p_item.poster,null)
assert.equal(finishCalls[0].p_item.overview,'')
assert.deepEqual(finishCalls[0].p_item.genres,['Боевик'])
assert.equal(finishCalls[1].p_item.runtime,42);assert.equal(finishCalls[1].p_item.creator,'Автор')
assert.equal(finishCalls[0].p_media_id,claims[0].media_id)
claims=[claim(123)];scenario='wrongId';assert.equal((await call()).status,207);assert.equal(finishCalls[0].p_error,'INVALID_TMDB_RESPONSE');assert.equal(finishCalls[0].p_item,null)
scenario='partial';assert.equal((await call()).status,207);assert.equal(finishCalls[0].p_error,'INVALID_TMDB_RESPONSE')
scenario='missing';assert.equal((await call()).status,207);assert.equal(finishCalls[0].p_error,'TMDB_HTTP_404')
claims=Array.from({length:20},(_,i)=>claim(i+1))
scenario='rate';const limited=await call();assert.equal(limited.body.failed,20);assert.equal(fetchCalls.length,4);assert.equal(finishCalls.length,20);assert.ok(finishCalls.every(c=>c.p_error==='TMDB_HTTP_429'))
scenario='normal';claims=[claim(123)];writeFail=true;assert.equal((await call()).body.writeFailed,1);assert.equal(finishCalls[1].p_error,'DB_WRITE_FAILED')
console.log('PASS Edge: authorization, empty run, movie/TV metadata, full replacement, bad responses, missing item, 429 backoff, write failure.')
