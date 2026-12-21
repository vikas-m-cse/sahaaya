// This separate preview is deliberately isolated from production.
// The fallback is a PUBLIC publishable browser key for the approved staging
// project. Do not add service-role keys or production secrets to this module.
export const stagingUrl = 'https://wsyrmaqopkqeoobbqysa.supabase.co';
const stagingPublicKey = 'sb_publishable_77eiOoNNdKbYdMOh_WcllQ_kefWU5U7';
const requestedUrl = import.meta.env.VITE_V2_SUPABASE_URL;
const requestedKey = import.meta.env.VITE_V2_SUPABASE_PUBLISHABLE_KEY;
export const supabaseUrl = requestedUrl && requestedKey ? requestedUrl : stagingUrl;
export const supabaseKey = requestedUrl && requestedKey ? requestedKey : stagingPublicKey;
export const staging = supabaseUrl === stagingUrl;
export const categories = [
 {id:'companionship',label:'Conversation & companionship',short:'Conversation',icon:'heart'},
 {id:'recreation',label:'Recreation & games',short:'Games',icon:'puzzle'},
 {id:'creative',label:'Creative arts',short:'Creative',icon:'palette'},
 {id:'music',label:'Music & culture',short:'Music',icon:'music'},
 {id:'assistive',label:'Digital & reading help',short:'Digital help',icon:'book'},
 {id:'outdoors',label:'Walking & outdoors',short:'Outdoors',icon:'sun'}
] as const;
export const slots = [
 {id:'sat_morning',label:'Saturday morning'}, {id:'sat_evening',label:'Saturday evening'},
 {id:'sun_morning',label:'Sunday morning'}, {id:'sun_evening',label:'Sunday evening'},
 {id:'weekday_evening',label:'Weekday evenings'}
];
export const documentKinds = [
 {id:'legal_registration',label:'Legal registration proof'},
 {id:'address_proof',label:'Residence address proof'},
 {id:'safety_policy',label:'Resident safety policy'}
];
export const categoryLabel = (id:string) => categories.find(c=>c.id===id)?.label ?? id;
