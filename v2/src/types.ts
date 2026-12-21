export type Role = 'volunteer'|'home'|'admin';
export interface Profile { id:string; full_name:string; email:string|null; phone:string|null; role:Role; created_at?:string }
export interface Identity extends Profile { volunteer_id?:string; home_id?:string }
export interface Volunteer { id:string; profile_id:string; bio:string; interests:string[]; availability:string[]; preferred_area:string|null; preferred_activity_types:string[]; emergency_contact:string; total_hours:number; completed_count:number }
export interface Evidence { kind:string; label:string; path:string; uploaded_at:string; file_name:string; content_type:string }
export interface Home { id:string; profile_id:string; name:string; description:string; city:string; address:string; contact_phone:string; resident_capacity:number|null; verification_status:string; verification_documents:Evidence[]; created_at?:string }
export interface PublicHome { id:string; name:string; area:string; resident_count:number|null }
export interface Activity { id:string; home_id:string; title:string; description:string; activity_type:string; date:string; start_time:string; end_time:string; duration_hours:number; volunteers_required:number; status:string; slot_id:string|null; required_skills:string[]; old_age_homes?:{name:string;city:string;address?:string}|null }
export interface PublicActivity { id:string; home_id:string; home_name:string; area:string; title:string; description:string; category:string; date:string; time_start:string; time_end:string; duration_hours:number; spots_needed:number; spots_filled:number }
export interface Catalog { homes:PublicHome[]; opportunities:PublicActivity[]; stats:{verified_homes:number; volunteer_hours:number; completed_moments:number};updated_at:string }
export interface Application {id:string; activity_id:string; volunteer_id:string; status:string; applied_at:string; reviewed_at:string|null; volunteer_note:string|null; coordinator_note:string|null;activities:Activity|null;volunteers?:{profile_id:string;profiles:Pick<Profile,'full_name'|'phone'>|null}|null}
export interface Attendance {id:string;activity_id:string;volunteer_id:string;status:string;hours:number;marked_at:string;activities:Pick<Activity,'title'|'date'|'old_age_homes'>|null}
export interface ChatMessage {id:string;application_id:string;sender_id:string;sender_role:Role;message:string;created_at:string}
export interface Feedback {id:string;activity_id:string;rating:number;comment:string;created_at:string}
export interface ActivityInput {title:string;description:string;activity_type:string;date:string;start_time:string;end_time:string;volunteers_required:number;slot_id:string;required_skills:string[]}
