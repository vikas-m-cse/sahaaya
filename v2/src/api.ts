import {createClient} from '@supabase/supabase-js';
import {supabaseUrl,supabaseKey,documentKinds} from './config';
import type {Identity,Role,Catalog,Volunteer,Home,Application,Activity,Attendance,ChatMessage,Feedback,ActivityInput,Profile,Evidence} from './types';
export const supabase = createClient(supabaseUrl,supabaseKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
type Result<T> = {data:T|null;error:{message:string;code?:string}|null};
function checked<T>(result:Result<T>):T {if(result.error)throw new Error(result.error.message);if(result.data===null)throw new Error('No matching record was found.');return result.data;}
function list<T>(result:Result<T[]>):T[]{if(result.error)throw new Error(result.error.message);return result.data??[];}
export async function getIdentity():Promise<Identity|null> {
 const local=await supabase.auth.getSession();if(local.error)throw local.error;if(!local.data.session)return null;
 const {data,error}=await supabase.auth.getUser();if(error)throw error;if(!data.user)return null;
 const profile=checked(await supabase.from('profiles').select('id,full_name,email,phone,role').eq('id',data.user.id).single()) as Profile;
 if(!['volunteer','home','admin'].includes(profile.role))throw new Error('Unknown account role.');
 const identity:Identity={...profile};
 if(profile.role==='volunteer')identity.volunteer_id=(checked(await supabase.from('volunteers').select('id').eq('profile_id',profile.id).single()) as {id:string}).id;
 if(profile.role==='home')identity.home_id=(checked(await supabase.from('old_age_homes').select('id').eq('profile_id',profile.id).single()) as {id:string}).id;
 return identity;
}
export async function signIn(email:string,password:string) {const {data,error}=await supabase.auth.signInWithPassword({email,password});if(error)throw error;return data;}
export async function signUp(email:string,password:string,meta:Record<string,unknown>) {return checked(await supabase.auth.signUp({email,password,options:{data:meta,emailRedirectTo:location.origin+'/v2/'}}));}
export async function resetPassword(email:string) {const {error}=await supabase.auth.resetPasswordForEmail(email,{redirectTo:location.origin+'/v2/'});if(error)throw error;}
export async function getCatalog():Promise<Catalog>{return checked(await supabase.from('site_catalog').select('homes,opportunities,stats,updated_at').eq('id',true).single()) as Catalog}
const activityFields='id,home_id,title,description,activity_type,date,start_time,end_time,duration_hours,volunteers_required,status,slot_id,required_skills';
const appFields='id,activity_id,volunteer_id,status,applied_at,reviewed_at,volunteer_note,coordinator_note';
const appJoin=appFields+',activities('+activityFields+',old_age_homes(name,city,address))';
export async function volunteerProfile(u:Identity):Promise<Volunteer>{
 const [p,d,att]=await Promise.all([supabase.from('volunteers').select('id,profile_id,bio,interests,availability,preferred_area,preferred_activity_types').eq('id',u.volunteer_id!).single(),supabase.from('volunteer_private_details').select('emergency_contact').eq('profile_id',u.id).maybeSingle(),supabase.from('attendance').select('hours').eq('volunteer_id',u.volunteer_id!).eq('status','present')]);
 if(d.error)throw d.error;const rows=list(att);
 return {...checked(p),emergency_contact:d.data?.emergency_contact??'',total_hours:rows.reduce((sum,a)=>sum+Number(a.hours),0),completed_count:rows.length} as Volunteer;
}
export async function saveVolunteer(u:Identity,v:{full_name:string;phone:string;bio:string;preferred_area:string;emergency_contact:string;interests:string[];availability:string[]}) {
 const {full_name,phone,emergency_contact,...prefs}=v;
 const a=await supabase.from('profiles').update({full_name,phone}).eq('id',u.id).select('id').single();checked(a);
 checked(await supabase.from('volunteers').update({...prefs,preferred_activity_types:prefs.interests}).eq('id',u.volunteer_id!).select('id').single());
 checked(await supabase.from('volunteer_private_details').upsert({profile_id:u.id,emergency_contact},{onConflict:'profile_id'}).select('profile_id').single());
}
export const PAGE_SIZE=24;
export async function volunteerApplications(u:Identity,page=0,status?:string):Promise<Application[]>{let q=supabase.from('applications').select(appJoin).eq('volunteer_id',u.volunteer_id!);if(status)q=q.eq('status',status);return list(await q.order('applied_at',{ascending:false}).range(page*PAGE_SIZE,(page+1)*PAGE_SIZE-1)) as unknown as Application[];}
export async function volunteerAttendance(u:Identity,page=0):Promise<Attendance[]>{return list(await supabase.from('attendance').select('id,activity_id,volunteer_id,status,hours,marked_at,activities(title,date,old_age_homes(name))').eq('volunteer_id',u.volunteer_id!).order('marked_at',{ascending:false}).range(page*PAGE_SIZE,(page+1)*PAGE_SIZE-1)) as unknown as Attendance[];}
export async function apply(u:Identity,a:string,note:string){return checked(await supabase.from('applications').insert({activity_id:a,volunteer_id:u.volunteer_id,status:'applied',volunteer_note:note.trim()||null}).select('id').single());}
export async function cancelApplication(id:string){checked(await supabase.from('applications').update({status:'cancelled'}).eq('id',id).eq('status','applied').select('id').single());}
export async function getHome(u:Identity):Promise<Home>{return checked(await supabase.from('old_age_homes').select('id,profile_id,name,description,city,address,contact_phone,resident_capacity,verification_status,verification_documents,created_at').eq('id',u.home_id!).single()) as Home;}
export async function saveHome(u:Identity,h:{name:string;description:string;city:string;address:string;contact_phone:string;resident_capacity:number;full_name:string}){const {full_name,...fields}=h;checked(await supabase.from('old_age_homes').update(fields).eq('id',u.home_id!).select('id').single());checked(await supabase.from('profiles').update({full_name}).eq('id',u.id).select('id').single());}
export async function homeActivities(u:Identity,page=0):Promise<Activity[]>{return list(await supabase.from('activities').select(activityFields).eq('home_id',u.home_id!).order('date',{ascending:false}).range(page*PAGE_SIZE,(page+1)*PAGE_SIZE-1)) as Activity[];}
export async function homeApplications(u:Identity,page=0):Promise<Application[]>{return list(await supabase.from('applications').select(appFields+',activities!inner('+activityFields+'),volunteers(profile_id,profiles(full_name,phone))').eq('activities.home_id',u.home_id!).order('applied_at',{ascending:false}).range(page*PAGE_SIZE,(page+1)*PAGE_SIZE-1)) as unknown as Application[];}
export async function saveActivity(u:Identity,a:ActivityInput,id?:string){const data={...a,slot_id:a.slot_id||null};const q=id?supabase.from('activities').update(data).eq('id',id).eq('home_id',u.home_id!):supabase.from('activities').insert({...data,home_id:u.home_id,status:'open'});return checked(await q.select('id').single());}
export async function setActivityStatus(id:string,status:string){checked(await supabase.from('activities').update({status}).eq('id',id).select('id').single());}
export async function review(id:string,status:'approved'|'rejected',note:string){return checked(await supabase.from('applications').update({status,coordinator_note:note.trim()||null,reviewed_at:new Date().toISOString()}).eq('id',id).eq('status','applied').select('id').single());}
export async function recordAttendance(id:string){return checked(await supabase.rpc('sahaaya_record_attendance_v2',{application_uuid:id}));}
export async function conversation(id:string):Promise<ChatMessage[]>{const rows=list(await supabase.from('application_messages').select('id,application_id,sender_id,sender_role,message,created_at').eq('application_id',id).order('created_at',{ascending:false}).order('id',{ascending:false}).limit(100));return rows.reverse() as ChatMessage[];}
export async function sendMessage(u:Identity,id:string,message:string){return checked(await supabase.from('application_messages').insert({application_id:id,sender_id:u.id,sender_role:u.role,message:message.trim()}).select('id').single());}
export async function addFeedback(u:Identity,activityId:string,rating:number,comment:string){const a=checked(await supabase.from('activities').select('home_id').eq('id',activityId).single());return checked(await supabase.from('feedback').insert({activity_id:activityId,volunteer_id:u.volunteer_id,home_id:(a as unknown as {home_id:string}).home_id,rating,comment:comment.trim()}).select('id').single());}
export async function getActivityFeedback(id:string):Promise<Feedback[]>{return list(await supabase.from('feedback').select('id,activity_id,rating,comment,created_at').eq('activity_id',id).order('created_at',{ascending:false}).limit(100)) as Feedback[];}
export async function uploadEvidence(u:Identity,h:Home,kind:string,file:File){
 if(!documentKinds.some(k=>k.id===kind))throw new Error('Choose a supported document.');
 const extMap:Record<string,string>={'application/pdf':'pdf','image/jpeg':'jpg','image/png':'png'};
 if(!extMap[file.type]||file.size>10*1024*1024)throw new Error('Choose a PDF, JPG or PNG under 10 MB.');
 const path=u.id+'/'+crypto.randomUUID()+'.'+extMap[file.type];
 const uploaded=await supabase.storage.from('home-verification').upload(path,file,{contentType:file.type,upsert:false});if(uploaded.error)throw uploaded.error;
 const doc:Evidence={kind,label:documentKinds.find(k=>k.id===kind)!.label,path,uploaded_at:new Date().toISOString(),file_name:file.name,content_type:file.type};
 const r=await supabase.from('old_age_homes').update({verification_documents:[...(h.verification_documents??[]),doc]}).eq('id',h.id).eq('verification_status','documents_required').select('id').single();
 if(r.error){await supabase.storage.from('home-verification').remove([path]);throw r.error;}
}
export async function evidenceUrl(path:string){return checked(await supabase.storage.from('home-verification').createSignedUrl(path,60)).signedUrl;}
export async function homesForAdmin(page=0,status?:string):Promise<Home[]>{let q=supabase.from('old_age_homes').select('id,profile_id,name,description,city,address,contact_phone,resident_capacity,verification_status,verification_documents,created_at').order('created_at',{ascending:false});if(status)q=q.eq('verification_status',status);return list(await q.range(page*PAGE_SIZE,(page+1)*PAGE_SIZE-1)) as Home[];}
export async function adminUsers(page=0):Promise<Profile[]>{return list(await supabase.from('profiles').select('id,full_name,email,phone,role,created_at').order('created_at',{ascending:false}).range(page*PAGE_SIZE,(page+1)*PAGE_SIZE-1)) as Profile[];}
export async function adminActivities(page=0):Promise<Activity[]>{return list(await supabase.from('activities').select(activityFields+',old_age_homes(name,city)').order('date',{ascending:false}).range(page*PAGE_SIZE,(page+1)*PAGE_SIZE-1)) as unknown as Activity[];}
export async function setHomeStatus(id:string,status:'documents_required'|'verified'|'rejected'){return checked(await supabase.from('old_age_homes').update({verification_status:status}).eq('id',id).select('id').single());}
async function count(table:string,filter?:[string,string]){let q=supabase.from(table).select('id',{count:'exact',head:true});if(filter)q=q.eq(...filter);const {count,error}=await q;if(error)throw error;return count??0;}
export async function dashboardCounts(u:Identity){
 if(u.role==='admin'){const [volunteers,homes,pending,activities,applications]=await Promise.all([count('profiles',['role','volunteer']),count('old_age_homes'),count('old_age_homes',['verification_status','pending']),count('activities'),count('applications')]);return {volunteers,homes,pending,activities,applications};}
 if(u.role==='volunteer'){const [applications,approved,attended]=await Promise.all([count('applications',['volunteer_id',u.volunteer_id!]),supabase.from('applications').select('id',{head:true,count:'exact'}).eq('volunteer_id',u.volunteer_id!).eq('status','approved'),supabase.from('attendance').select('id',{head:true,count:'exact'}).eq('volunteer_id',u.volunteer_id!).eq('status','present')]);if(approved.error)throw approved.error;if(attended.error)throw attended.error;return {applications,approved:approved.count??0,attended:attended.count??0};}
 const [activities,pending]=await Promise.all([count('activities',['home_id',u.home_id!]),supabase.from('applications').select('id,activities!inner(home_id)',{head:true,count:'exact'}).eq('activities.home_id',u.home_id!).eq('status','applied')]);if(pending.error)throw pending.error;return {activities,pending:pending.count??0};
}
