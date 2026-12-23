import { createClient } from '@supabase/supabase-js'
import type { Entry, EntryFields, Media, Profile } from './types'
const url=import.meta.env.VITE_SUPABASE_URL?.trim()
const key=import.meta.env.VITE_SUPABASE_ANON_KEY?.trim()
export const superConfigured=Boolean(url?.startsWith('https://') && key)
export const supabase=superConfigured?createClient(url!,key!):null
export const entrySelect='*, media:media_catalog(*)'
export async function fetchEntries(id:string):Promise<Entry[]>{
  if(!supabase) return []
  const {data,error}=await supabase.from('entries').select(entrySelect).eq('user_id',id).order('updated_at',{ascending:false})
  if(error)throw error
  return (data??[]) as unknown as Entry[]
}
export async function fetchProfiles():Promise<Profile[]>{
  if(!supabase)return []
  const {data,error}=await supabase.from('profiles').select('*').order('display_name').limit(200)
  if(error)throw error
  return data as Profile[]
}
export async function fetchProfile(id:string):Promise<Profile|null>{
  if(!supabase)return null
  const {data,error}=await supabase.from('profiles').select('*').eq('id',id).maybeSingle()
  if(error)throw error
  return data as Profile|null
}
export async function saveEntry(userId:string,media:Media,fields:EntryFields):Promise<Entry>{
  if(!supabase)throw new Error('Подключите Supabase')
  const {id:_ignored,...input}=media
  const {error:catalogError}=await supabase.from('media_catalog').upsert(input,{onConflict:'catalog_key',ignoreDuplicates:true})
  if(catalogError)throw catalogError
  const {data:catalog,error:findError}=await supabase.from('media_catalog').select('*').eq('catalog_key',media.catalog_key).single()
  if(findError)throw findError
  const {data,error}=await supabase.from('entries').upsert({...fields, user_id:userId,media_id:catalog.id,updated_at:new Date().toISOString()},{onConflict:'user_id,media_id'}).select(entrySelect).single()
  if(error)throw error
  return data as unknown as Entry
}
export async function removeEntry(id:string){
  if(!supabase)throw new Error('База не подключена')
  const {error}=await supabase.from('entries').delete().eq('id',id)
  if(error)throw error
}
export async function updateProfile(profile:Profile):Promise<Profile>{
  if(!supabase)throw new Error('База не подключена')
  const {id,...fields}=profile
  const {data,error}=await supabase.from('profiles').update(fields).eq('id',id).select('*').single()
  if(error)throw error
  return data as Profile
}
const tmdbKey=import.meta.env.VITE_TMDB_API_KEY?.trim()
export const hasTmdb=Boolean(tmdbKey)
export async function searchTmdb(query:string):Promise<Media[]>{
  if(!tmdbKey)return []
  const params=new URLSearchParams({query,language:'ru-RU',include_adult:'false'})
  const headers:Record<string,string>={}
  if(tmdbKey.startsWith('ey'))headers.Authorization='Bearer '+tmdbKey
  else params.set('api_key',tmdbKey)
  const res=await fetch('https://api.themoviedb.org/3/search/multi?'+params,{headers})
  if(!res.ok)throw new Error('Не удалось выполнить поиск TMDB ('+res.status+')')
  const body=await res.json()
  const genreNames:Record<number,string>={28:'Боевик',12:'Приключения',16:'Мультфильм',35:'Комедия',80:'Криминал',99:'Документальный',18:'Драма',10751:'Семейный',14:'Фэнтези',36:'История',27:'Ужасы',10402:'Музыка',9648:'Детектив',10749:'Мелодрама',878:'Фантастика',53:'Триллер',10752:'Военный',37:'Вестерн',10759:'Боевик',10765:'Фантастика',10768:'Военный'}
  return (body.results??[]).filter((r:any)=>r.media_type==='movie'||r.media_type==='tv').slice(0,12).map((r:any)=>({id:'tmdb-'+r.media_type+'-'+r.id,catalog_key:'tmdb:'+r.media_type+':'+r.id,title:r.title||r.name,type:r.media_type,year:Number((r.release_date||r.first_air_date||'').slice(0,4))||null,poster:r.poster_path?'https://image.tmdb.org/t/p/w500'+r.poster_path:null,genres:(r.genre_ids??[]).map((g:number)=>genreNames[g]).filter(Boolean),runtime:null,overview:r.overview||'',creator:''}))
}
