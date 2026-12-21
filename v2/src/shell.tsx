import {NavLink,Outlet,useNavigate} from 'react-router-dom';
import {LayoutDashboard,Compass,CalendarDays,ClipboardList,Clock,UserRound,Building2,Users,ShieldCheck,LogOut,ChevronRight} from 'lucide-react';
import {Brand,Button,useToast} from './ui';
import {useAuth} from './auth';
import {initials,friendlyError} from './utils';
import {staging} from './config';
import type {Role} from './types';
export const menus={
 volunteer:[['','Overview',LayoutDashboard],['discover','Discover',Compass],['applications','Applications',ClipboardList],['schedule','Schedule',CalendarDays],['impact','My impact',Clock],['profile','Profile',UserRound]],
 home:[['','Overview',LayoutDashboard],['activities','Activities',CalendarDays],['applications','Volunteers',Users],['verification','Verification',ShieldCheck],['profile','Home profile',Building2]],
 admin:[['','Overview',LayoutDashboard],['homes','Care homes',Building2],['users','People',Users],['activities','Activities',CalendarDays]]
} as const;
export function Shell({role}:{role:Role}){const auth=useAuth(),u=auth.user!,nav=useNavigate(),toast=useToast();return <div className="app-shell"><aside className="sidebar"><Brand light/><div className="workspace-label">{role==='home'?'Care home':role==='admin'?'Administration':'Volunteer'} workspace</div><nav aria-label="Workspace navigation">{menus[role].map(([path,label,Icon])=><NavLink key={path} end={!path} to={'/'+role+(path?'/'+path:'')} className={({isActive})=>isActive?'active':''}><Icon size={20}/><span>{label}</span><ChevronRight size={15} className="nav-chevron"/></NavLink>)}</nav><div className="sidebar-bottom"><div className="sidebar-user"><span className="avatar">{initials(u.full_name)}</span><div><strong>{u.full_name}</strong><small>{role==='home'?'Coordinator':role==='admin'?'Administrator':'Volunteer'}</small></div></div><Button variant="ghost" onClick={async()=>{try{await auth.logout();nav('/')}catch(e){toast(friendlyError(e),true)}}}><LogOut size={18}/> Sign out</Button></div></aside><main className="app-main"><header className="app-top"><div className="mobile-brand"><Brand/></div><div className="top-label">Your workspace</div><div className="top-right">{staging&&<span className="preview-pill">Staging</span>}<span className="top-user">{u.full_name}</span><span className="avatar">{initials(u.full_name)}</span><button aria-label="Sign out" className="mobile-logout" onClick={async()=>{try{await auth.logout();nav('/')}catch(e){toast(friendlyError(e),true)}}}><LogOut size={20}/></button></div></header><div className="app-content"><Outlet/></div></main></div>}
