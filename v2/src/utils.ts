import type { PublicActivity,Volunteer } from './types';
export function indiaNow(now = new Date()) {
 const parts = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(now);
 const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));return {date:p.year+'-'+p.month+'-'+p.day,time:p.hour+':'+p.minute+':'+p.second};
}
export function upcoming(date:string,start:string,now=new Date()) {const t=indiaNow(now);return date+'T'+(start.length===5?start+':00':start.slice(0,8))>t.date+'T'+t.time}
export function available(a:PublicActivity) {return upcoming(a.date,a.time_start)&&a.spots_needed>a.spots_filled}
export function dateLabel(date:string|undefined|null, options:Intl.DateTimeFormatOptions={weekday:'short',day:'numeric',month:'short'}) {if(!date)return 'Date unavailable';return new Date(date.slice(0,10)+'T12:00:00Z').toLocaleDateString('en-IN',{...options,timeZone:'UTC'})}
export function timeLabel(time:string|undefined) {if(!time)return '—';return time.slice(0,5)}
export function initials(name:string) {return name.trim().split(/\s+/).map(s=>s[0]).slice(0,2).join('').toUpperCase()||'S'}
export function matchReasons(a:PublicActivity,v:Volunteer|null|undefined) {if(!v)return {score:0,reasons:[]};const reasons:string[]=[];let score=0;if(v.interests.includes(a.category)){score+=3;reasons.push('Matches your interests')};const p=v.preferred_area?.toLowerCase().trim();if(p&&a.area.toLowerCase().includes(p)){score+=2;reasons.push('Matches your preferred area')};const weekday=new Date(a.date+'T12:00:00Z').getUTCDay();const hour=Number(a.time_start.slice(0,2));const slot=weekday===0?(hour<13?'sun_morning':'sun_evening'):weekday===6?(hour<13?'sat_morning':'sat_evening'):hour>=17?'weekday_evening':null;if(slot&&v.availability.includes(slot)){score+=3;reasons.push('Fits your availability')};return {score,reasons}}
export function friendlyError(error:unknown) {return error instanceof Error?error.message:typeof error==='object'&&error&&'message' in error?String(error.message):'Something went wrong. Please try again.'}
