import {createContext,useContext,useEffect,useState,type ReactNode} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {Navigate,Link,useNavigate} from 'react-router-dom';
import {useForm} from 'react-hook-form';
import {z} from 'zod';
import {zodResolver} from '@hookform/resolvers/zod';
import {HeartHandshake,Mail,LockKeyhole,ArrowLeft} from 'lucide-react';
import {getIdentity,signIn,signUp,resetPassword,supabase} from './api';
import {Brand,Button,Field,ErrorState,Skeleton,useToast} from './ui';
import {friendlyError} from './utils';
import {staging} from './config';
import type {Identity,Role} from './types';
type Auth = {user:Identity|null;loading:boolean;error:unknown;refresh:()=>Promise<unknown>;logout:()=>Promise<void>;recovering:boolean;finishRecovery:()=>void};
const AuthContext=createContext<Auth|null>(null);
export function AuthProvider({children}:{children:ReactNode}){
 const qc=useQueryClient();const [recovering,setRecovering]=useState(false);
 const q=useQuery({queryKey:['identity'],queryFn:getIdentity,staleTime:30000,retry:false,refetchOnWindowFocus:true});
 useEffect(()=>{const {data}=supabase.auth.onAuthStateChange((event)=>{if(event==='PASSWORD_RECOVERY')setRecovering(true);
  if(event==='SIGNED_OUT'){void qc.cancelQueries();qc.setQueryData(['identity'],null);qc.removeQueries({predicate:q=>q.queryKey[0]!=='identity'})}
  else if(event==='SIGNED_IN'||event==='USER_UPDATED'||event==='TOKEN_REFRESHED'||event==='INITIAL_SESSION'){setTimeout(()=>qc.invalidateQueries({queryKey:['identity']}),0)}
 });return()=>data.subscription.unsubscribe()},[qc]);
 const logout=async()=>{const {error}=await supabase.auth.signOut();if(error)throw error;await qc.cancelQueries();qc.setQueryData(['identity'],null);qc.removeQueries({predicate:q=>q.queryKey[0]!=='identity'})};
 return <AuthContext.Provider value={{user:q.data??null,loading:q.isPending,error:q.error,refresh:()=>q.refetch(),logout,recovering,finishRecovery:()=>setRecovering(false)}}>{children}</AuthContext.Provider>
}
export function useAuth(){const a=useContext(AuthContext);if(!a)throw Error('Auth provider missing');return a}
export function RequireRole({role,children}:{role?:Role;children:ReactNode}){const a=useAuth();if(a.loading)return <div className="auth-loading"><Brand/><Skeleton count={1}/></div>;if(a.error)return <main className="auth-loading"><Brand/><ErrorState error={a.error} retry={()=>void a.refresh()}/><Button variant="secondary" onClick={()=>void a.logout()}>Sign out</Button></main>;if(!a.user)return <Navigate to="/login" replace/>;if(role&&a.user.role!==role)return <Navigate to={'/'+a.user.role} replace/>;return <>{children}</>}
const loginSchema=z.object({email:z.string().email('Enter a valid email address'),password:z.string().min(1,'Enter your password')});
type LoginValues=z.infer<typeof loginSchema>;
export function AuthPage({mode='login'}:{mode?:'login'|'join'|'home'|'reset'}) {
 const auth=useAuth(),nav=useNavigate(),toast=useToast();
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[success,setSuccess]=useState('');
 const login=useForm<LoginValues>({resolver:zodResolver(loginSchema),defaultValues:{email:'',password:''}});
 useEffect(()=>{setError('');setSuccess('')},[mode]);
 if(auth.user&&!auth.recovering&&mode==='login')return <Navigate to={'/'+auth.user.role} replace/>;
 const run=async(fn:()=>Promise<void>)=>{setBusy(true);setError('');try{await fn()}catch(e){setError(friendlyError(e))}finally{setBusy(false)}};
 const handleLogin=login.handleSubmit(v=>run(async()=>{await signIn(v.email.trim(),v.password);await auth.refresh();}));
 const submitJoin=(e:React.FormEvent<HTMLFormElement>)=>{e.preventDefault();const fd=new FormData(e.currentTarget);const get=(k:string)=>String(fd.get(k)||'').trim();
  void run(async()=>{const email=get('email'),password=String(fd.get('password')||'');
   if(!z.string().email().safeParse(email).success||password.length<8)throw Error('Use a valid email and a password of at least eight characters.');
   const home=mode==='home';const meta=home?{role:'home',full_name:get('name'),phone:get('phone'),home_name:get('home_name'),city:get('city'),address:get('address'),description:get('description')||'Care home',resident_capacity:Number(get('capacity'))}:{role:'volunteer',full_name:get('name'),phone:get('phone'),preferred_area:get('city'),interests:[],availability:[]};
   if(home&&(!Number.isInteger(meta.resident_capacity)||Number(meta.resident_capacity)<=0))throw Error('Enter a valid resident capacity.');
   const result=await signUp(email,password,meta);
   if(!result.session){setSuccess('Account request received. Check your inbox for the confirmation link before signing in.');return;}
   await auth.refresh();nav(home?'/home':'/volunteer',{replace:true});
  })};
 const recovery=auth.recovering;
 const title=recovery?'Choose a new password':mode==='login'?'Welcome back.':mode==='reset'?'Reset your password.':mode==='home'?'Partner with Sahaaya.':'Make your time matter.';
 return <main className="auth-layout"><aside className="auth-story"><Brand light/><div className="auth-story-content"><span className="story-icon"><HeartHandshake size={37}/></span><h2>A little time.<br/>A lot of humanity.</h2><p>Connect with care homes, share meaningful moments and make an impact in your community.</p></div><small>Built around care, connection and trust.</small></aside><section className="auth-main"><Link to="/" className="back-link"><ArrowLeft size={17}/> Back to Sahaaya</Link><div className="auth-form"><div className="auth-heading"><div className="mobile-brand"><Brand/></div><h1>{title}</h1><p>{recovery?'Set a secure password for your account.':mode==='login'?'Sign in to manage your volunteering journey.':mode==='home'?'Register your care home for review.':mode==='reset'?'Enter the email address associated with your account.':'Create your volunteer account.'}</p></div>
 {staging&&<div className="preview-note">Staging preview — use test accounts only. Production accounts are not shared here.</div>}
 {error&&<div className="form-error" role="alert">{error}</div>}{success&&<div className="form-success" role="status">{success}</div>}
 {recovery?<form className="stack" onSubmit={e=>{e.preventDefault();const p=String(new FormData(e.currentTarget).get('password')||'');void run(async()=>{if(p.length<8)throw Error('Use at least eight characters.');const {error}=await supabase.auth.updateUser({password:p});if(error)throw error;auth.finishRecovery();toast('Password updated.');nav('/login')})}}><Field label="New password"><input name="password" type="password" minLength={8} required autoComplete="new-password"/></Field><Button busy={busy}>Update password</Button></form>:mode==='login'?<form className="stack" onSubmit={handleLogin}><Field label="Email address"><div className="input-with-icon"><Mail size={18}/><input type="email" placeholder="you@example.com" autoComplete="email" {...login.register('email')}/></div>{login.formState.errors.email&&<small className="field-error">{login.formState.errors.email.message}</small>}</Field><Field label="Password"><div className="input-with-icon"><LockKeyhole size={18}/><input type="password" placeholder="Your password" autoComplete="current-password" {...login.register('password')}/></div>{login.formState.errors.password&&<small className="field-error">{login.formState.errors.password.message}</small>}</Field><Link className="small-link" to="/reset">Forgot password?</Link><Button busy={busy} type="submit">Sign in</Button><p className="form-foot">New to Sahaaya? <Link to="/join">Create an account</Link></p></form>:mode==='reset'?<form className="stack" onSubmit={e=>{e.preventDefault();const email=String(new FormData(e.currentTarget).get('email'));void run(async()=>{await resetPassword(email);setSuccess('If an account exists, a reset email has been requested. Check your inbox.')})}}><Field label="Email address"><input type="email" name="email" required autoComplete="email"/></Field><Button busy={busy}>Request password reset</Button><Link className="small-link" to="/login">Back to sign in</Link></form>:<form className="stack" onSubmit={submitJoin}><Field label={mode==='home'?'Coordinator name':'Full name'}><input name="name" required autoComplete="name"/></Field>{mode==='home'&&<Field label="Care home name"><input name="home_name" required autoComplete="organization"/></Field>}<Field label="Email address"><input type="email" name="email" autoComplete="email" required/></Field><Field label="Password" help="At least 8 characters"><input type="password" name="password" minLength={8} autoComplete="new-password" required/></Field><Field label="Contact phone"><input type="tel" name="phone" autoComplete="tel" required/></Field><Field label="City or area"><input name="city" autoComplete="address-level2" required/></Field>{mode==='home'&&<><Field label="Residence address"><input name="address" required/></Field><Field label="Resident capacity"><input name="capacity" type="number" min="1" max="10000" required/></Field><Field label="About your home"><textarea name="description" rows={3} required/></Field></>}<Button busy={busy}> {mode==='home'?'Submit registration':'Create account'}</Button><p className="form-foot">Already registered? <Link to="/login">Sign in</Link></p><p className="form-foot">{mode==='home'?<Link to="/join">Join as a volunteer instead</Link>:<Link to="/register-home">Register a care home instead</Link>}</p></form>}
 </div></section></main>
}
