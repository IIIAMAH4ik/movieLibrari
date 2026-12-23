import type { Entry, Media, Profile } from './types'
const poster = (path:string) => 'https://image.tmdb.org/t/p/w500'+path
const films: [string,string,'movie'|'tv',number,string,string[],number|null,string,number][] = [
  ['157336','Интерстеллар','movie',2014,'/gEU2QniE6E77NI6lCU6MxlNBvIx.jpg',['Фантастика','Драма'],169,'Кристофер Нолан',9.5],
  ['27205','Начало','movie',2010,'/9gk7adHYeDvHkCSEqAvQNLV5Uge.jpg',['Фантастика','Триллер'],148,'Кристофер Нолан',9],
  ['1124','Престиж','movie',2006,'/bdN3gXuIZYaJP7ftKK2sU0nPtEA.jpg',['Драма','Триллер'],130,'Кристофер Нолан',8.5],
  ['693134','Дюна: Часть вторая','movie',2024,'/1pdfLvkbY9ohJlCjQH2CZjjYVvJ.jpg',['Фантастика','Приключения'],166,'Дени Вильнёв',8.5],
  ['550','Бойцовский клуб','movie',1999,'/pB8BM7pdSp6B6Ih7QZ4DrQ3PmJK.jpg',['Драма','Триллер'],139,'Дэвид Финчер',9],
  ['438631','Дюна','movie',2021,'/d5NXSklXo0qyIYkgV94XAgMIckC.jpg',['Фантастика','Приключения'],155,'Дени Вильнёв',8],
  ['680','Криминальное чтиво','movie',1994,'/d5iIlFn5s0ImszYzBPb8JPIfbXD.jpg',['Криминал','Драма'],154,'Квентин Тарантино',8.5],
  ['155','Тёмный рыцарь','movie',2008,'/qJ2tW6WMUDux911r6m7haRef0WH.jpg',['Боевик','Криминал'],152,'Кристофер Нолан',9],
  ['278','Побег из Шоушенка','movie',1994,'/9cqNxx0GxF0bflZmeSMuL5tnGzr.jpg',['Драма'],142,'Фрэнк Дарабонт',9.5],
  ['78','Бегущий по лезвию','movie',1982,'/63N9uy8nd9j7Eog2axPQ8lbr3Wj.jpg',['Фантастика','Триллер'],117,'Ридли Скотт',8],
  ['1396','Во все тяжкие','tv',2008,'/3xnWaLQjelJDDF7LT1WBo6f4BRe.jpg',['Драма','Криминал'],null,'Винс Гиллиган',9.5],
  ['66732','Очень странные дела','tv',2016,'/49WJfeN0moxb9IPfGn8AIqMGskD.jpg',['Фантастика','Драма'],null,'Братья Даффер',8],
  ['872585','Оппенгеймер','movie',2023,'/ptpr0kGAckfQkJeJIt8st5dglvd.jpg',['Драма','История'],180,'Кристофер Нолан',8.5],
  ['335984','Бегущий по лезвию 2049','movie',2017,'/gajva2L0rPYkEWjzgFlBXCAVBE5.jpg',['Фантастика','Драма'],164,'Дени Вильнёв',9],
]
export const demoMedia:Media[] = films.map(([id,title,type,year,posterPath,genres,runtime,creator])=>({id:'demo-'+type+'-'+id,catalog_key:'tmdb:'+type+':'+id,title,type,year,poster:poster(posterPath),genres,runtime,overview:'',creator}))
export const demoProfile:Profile = {id:'demo',username:'filmlover',display_name:'Киноман',bio:'Демонстрационный профиль',is_public:true}
function dateAgo(month:number,day:number){
  const d=new Date();d.setDate(1);d.setMonth(d.getMonth()-month);d.setDate(day);return d.toLocaleDateString('sv-SE')
}
export const demoEntries:Entry[] = demoMedia.map((media,i)=>{
  const planned=i>=12
  const watched_date=planned?null:dateAgo([0,0,0,1,1,2,2,3,3,4,4,5][i]??0,Math.max(1, Math.min(new Date().getDate(),22-i)))
  return {id:'entry-'+i,user_id:'demo',media_id:media.id,media,status:planned?'planned':'watched',rating:planned?null:films[i][8],watched_date,review:'',favorite:[0,4,8].includes(i),updated_at:new Date().toISOString()}
})
export const samplePeople:Profile[]=[
  {id:'sample-alex',username:'alex_cinema',display_name:'Алекс',bio:'Научная фантастика и триллеры',is_public:true},
  {id:'sample-nika',username:'nika_film',display_name:'Ника',bio:'Драма и авторское кино',is_public:true}
]
export function sampleEntries(id:string):Entry[]{
  return demoEntries.filter((e,i)=>e.status==='watched'&&(id==='sample-alex'?i%3!==1:i%3!==2)).map((e,i)=>({...e,id:id+'-'+i,user_id:id,rating:Math.max(1,Math.min(10,(e.rating??8)+(id==='sample-alex'?(i%3-1)*.5:(i%2?-.5:.5))))}))
}
