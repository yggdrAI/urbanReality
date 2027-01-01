import {useEffect,useState} from 'react';
import useStore from '../../store/useMapStore';
import {AccountSection} from '../components/AccountSection';
import TopSearch from '../layout/TopSearch';
import {Tool,Panel,Icon} from './Controls';
import {applyVisualPreset} from '../../engines/MapVisualPresets';
import MapEngine from '../../engines/MapEngine';
import SimulationClock from '../../simulation/SimulationClock.js';
import {applyMapDimension} from '../../engines/DigitalTwinEngine';
import BottomDock from './BottomDock';
import PanelBoundary from './PanelBoundary';

/*
 * Global chrome, as in the Environment reference: one glass top bar (brand,
 * modes, search, alerts, account), one map-control stack on the right and one
 * bottom dock (conditions, timeline, legend). Every other tool lives in the
 * account menu, and panels appear only when a mode or tool asks for them.
 */

const groups=[
 ['Explore',[['city','Camera views','views'],['places','Saved places'],['search','Search & recents'],['time','Sky & year'],['fly','Fly through city'],['locate','My location']]],
 ['Intelligence',[['overview','Air quality network','air'],['environment','Environment layers','layers'],['station','Monitoring stations'],['hotspots','Pollution hotspots','alert'],['emergency','Emergency layers','shield']]],
 ['Digital twin',[['simulation','Simulation'],['infrastructure','Infrastructure','city'],['terrain','Terrain'],['twin','Buildings & 3D','cube']]],
 ['Analytics',[['analytics','Air analytics'],['history','Historical trends','time'],['forecast','Forecasts','trend'],['issues','City issues & AI','intelligence']]],
 ['System',[['settings','Settings'],['sources','Data sources','layers'],['status','System status']]]
];

const SUBTITLE={explore:'Urban Digital Twin',aqi:'Air Quality Intelligence',environment:'Environmental Intelligence',simulation:'City Simulation',analytics:'City Analytics',intelligence:'Urban Intelligence'};
const MODES=[
 ['explore','Explore','explore'],
 ['aqi','AQI','air'],
 ['environment','Environment','environment'],
 ['simulation','Simulation','simulation'],
 ['analytics','Analytics','analytics'],
 ['intelligence','Intelligence','intelligence'],
];
const AIR_PAGES=['overview','station','forecast','history','sources','status'];

/** Which top-level mode is the user in, derived from existing app state. */
function useMode(){
 const page=useStore(s=>s.workspace);
 const air=useStore(s=>s.aqiMode);
 const appMode=useStore(s=>s.appMode);
 if(appMode==='simulation')return 'simulation';
 if(['environment','infrastructure','emergency'].includes(page))return 'environment';
 if(page==='analytics')return 'analytics';
 if(page==='insight')return 'intelligence';
 if(air||AIR_PAGES.includes(page))return 'aqi';
 return 'explore';
}

function leaveSimulation(){
 const s=useStore.getState();
 if(s.appMode!=='simulation')return;
 try{SimulationClock.pause({})}catch{/* clock not started */}
 s.setAppMode('explore');
}

export default function Navigation({onLocationSelect,onFlyThrough,ready,onRequestLogin}){
 const page=useStore(s=>s.workspace), set=useStore(s=>s.setWorkspace), air=useStore(s=>s.aqiMode);
 const alerts=useStore(s=>s.aqiAlerts);
 const user=useStore(s=>s.user);
 const mode=useMode();

 const action=id=>{
   const s=useStore.getState();
   set(null);
   if(id==='search'){requestAnimationFrame(()=>document.querySelector('.ur-search input')?.focus());return}
   if(id==='simulation'){s.setAqiMode(false);s.setAppMode('simulation');return}
   if(id==='twin'){s.setDigitalTwinPanelOpen(true);return}
   if(id==='issues'){s.setActivePanel('city-issues');return}
   if(id==='terrain'){applyVisualPreset('terrain');set('environment');return}
   if(id==='fly'){onFlyThrough();return}
   if(id==='locate'){locateMe();return}
   if(['overview','station','forecast','history','hotspots','sources','status','analytics','insight'].includes(id)){
     leaveSimulation();
     if(!air)s.setAqiMode(true);
     s.setAqiFocusHotspots(id==='hotspots');
     if(id==='forecast'||id==='hotspots')s.setAqiMapHorizon(24);
     if(id==='overview')s.setAqiMapHorizon('current');
   }
   set(id==='hotspots'?'overview':id);
 };
 const toggle=id=>page===id?set(null):action(id);
 // Esc closes the open panel (unless a text field or dialog has it).
 useEffect(()=>{
   const onKey=e=>{
     if(e.key!=='Escape'||e.defaultPrevented)return;
     const t=e.target;
     if(t?.closest?.('input,textarea,select,[role=dialog],.ur-search'))return;
     if(useStore.getState().workspace){set(null);e.preventDefault()}
   };
   window.addEventListener('keydown',onKey);
   return ()=>window.removeEventListener('keydown',onKey);
 },[set]);

 const selectMode=id=>{
   const s=useStore.getState();
   if(id===mode&&id!=='explore'){ // second click on an active mode returns to the clean map
     if(id==='simulation')leaveSimulation();
     else{set(null);if(id==='aqi')s.setAqiMode(false)}
     return;
   }
   if(id==='simulation'){action('simulation');return}
   leaveSimulation();
   if(id==='explore'){set(null);if(air)s.setAqiMode(false);return}
   if(id==='aqi'){action('station');return}
   if(id==='environment'){set('environment');return}
   if(id==='analytics'){action('analytics');return}
   if(id==='intelligence'){action('insight');return}
 };

 return <>
 <header className="ur-topbar" aria-label="Urban Reality OS">
  <div className="ur-brand">
   <svg width="24" height="24" viewBox="0 0 32 32" aria-hidden="true"><defs><linearGradient id="ur-logo" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#67e8f9"/><stop offset="1" stopColor="#0891b2"/></linearGradient></defs><path fill="url(#ur-logo)" d="M16 2.5 30 28.5H21.6L16 17.6 10.4 28.5H2z"/><path fill="#a5f3fc" opacity=".55" d="M16 17.6 21.6 28.5H10.4z"/></svg>
   <div><strong>Urban Reality OS</strong><small>{SUBTITLE[mode]}</small></div>
  </div>
  <nav className="ur-modes" aria-label="Modes">
   {MODES.map(([id,label,icon])=><button key={id} type="button" aria-pressed={mode===id} aria-label={label} onClick={()=>selectMode(id)}><Icon name={icon} size={16}/><span>{label}</span></button>)}
  </nav>
  <div className="ur-topbar__end">
   <TopSearch onLocationSelect={onLocationSelect}/>
   <Tool icon="bell" label={alerts?.length?`${alerts.length} air quality alerts`:'Alerts'} quiet badge={alerts?.length>0} onClick={()=>{const s=useStore.getState();leaveSimulation();if(!air)s.setAqiMode(true);s.setAqiAlertsOpen?.(true);set('overview')}}/>
   <button type="button" className="ur-avatar" aria-label={user?'Account and all tools':'Sign in and all tools'} title="Account and all tools" aria-pressed={page==='menu'} onClick={()=>toggle('menu')}>
    {user?.name||user?.email?<span>{String(user.name||user.email).trim().charAt(0).toUpperCase()}</span>:<Icon name="user" size={18}/>}
   </button>
  </div>
 </header>

 <PanelBoundary name="Map controls" quiet><MapControls layersOpen={['environment','infrastructure','emergency'].includes(page)} toggleLayers={()=>toggle('environment')}/></PanelBoundary>
 {ready&&<PanelBoundary name="Bottom dock" quiet><BottomDock/></PanelBoundary>}

 {page==='menu'&&<PanelBoundary name="All tools" onClose={()=>set(null)}><Panel title="All tools" subtitle="Every Urban Reality OS workspace" icon="apps" close={()=>set(null)} side="right">
   {groups.map(([title,links])=><section className="os-group" key={title}><h3>{title}</h3><div>{links.map(([key,label,icon])=><button key={key} disabled={key==='fly'&&!ready} onClick={()=>action(key)}><Icon name={icon||key}/>{label}</button>)}</div></section>)}
   <AccountSection onRequestLogin={()=>{set(null);onRequestLogin()}}/>
 </Panel></PanelBoundary>}
 </>
}

/* ── Map controls: north, zoom, 2D/3D, layers, fullscreen ── */
function useBearing(){
 const ready=useStore(s=>s.mapReady);
 const [bearing,setBearing]=useState(0);
 useEffect(()=>{
   const map=ready&&MapEngine.getMap();
   if(!map)return;
   const sync=()=>setBearing(map.getBearing());
   sync();map.on('rotate',sync);
   return ()=>map.off('rotate',sync);
 },[ready]);
 return bearing;
}
const motionOk=()=>!matchMedia('(prefers-reduced-motion: reduce)').matches;
function ease(opts){const map=MapEngine.getMap();if(!map)return;motionOk()?map.easeTo({...opts,duration:500}):map.jumpTo(opts)}

function locateMe(){
 const note=msg=>useStore.getState().setNotification?.(msg);
 if(!navigator.geolocation)return note('Location is not available in this browser.');
 navigator.geolocation.getCurrentPosition(p=>{
   const map=MapEngine.getMap();
   const o={center:[p.coords.longitude,p.coords.latitude],zoom:15};
   if(map)motionOk()?map.flyTo({...o,duration:1200}):map.jumpTo(o);
 },()=>note('Location permission was not granted.'),{timeout:10000});
}

function useFullscreen(){
 const [on,setOn]=useState(()=>!!document.fullscreenElement);
 useEffect(()=>{
   const sync=()=>setOn(!!document.fullscreenElement);
   document.addEventListener('fullscreenchange',sync);
   return ()=>document.removeEventListener('fullscreenchange',sync);
 },[]);
 const toggle=()=>{
   try{
     if(document.fullscreenElement)document.exitFullscreen?.();
     else document.documentElement.requestFullscreen?.();
   }catch{/* not allowed */}
 };
 return [on,toggle,!!document.documentElement.requestFullscreen];
}

function MapControls({layersOpen,toggleLayers}){
 const bearing=useBearing();
 const cesium=useStore(s=>s.cesiumActive);
 const dimension=useStore(s=>s.mapDimension)||'3d';
 const [full,toggleFull,canFull]=useFullscreen();
 if(cesium)return null;
 const is3d=dimension!=='2d';
 const btn='ur-mapctl__btn';
 return <div className="ur-mapctl" role="toolbar" aria-orientation="vertical" aria-label="Map controls">
  <button type="button" className={btn+' ur-compass'} aria-label="Reset north" data-tip="Reset north" onClick={()=>ease({bearing:0})}>
   <span style={{transform:`rotate(${-bearing}deg)`}}><Icon name="north" size={15}/></span>
  </button>
  <i className="ur-mapctl__sep" aria-hidden="true"/>
  <button type="button" className={btn} aria-label="Zoom in" data-tip="Zoom in" onClick={()=>MapEngine.getMap()?.zoomIn()}><Icon name="plus" size={17}/></button>
  <button type="button" className={btn} aria-label="Zoom out" data-tip="Zoom out" onClick={()=>MapEngine.getMap()?.zoomOut()}><Icon name="min" size={17}/></button>
  <i className="ur-mapctl__sep" aria-hidden="true"/>
  <button type="button" className={btn+' ur-mapctl__3d'} aria-pressed={is3d} aria-label={is3d?'3D view on. Switch to 2D':'2D view. Switch to 3D'} data-tip={is3d?'Switch to 2D':'Switch to 3D'}
    onClick={()=>applyMapDimension(is3d?'2d':'3d')}>{is3d?'3D':'2D'}</button>
  <button type="button" className={btn} aria-label="Layers" data-tip="Layers" aria-pressed={layersOpen} onClick={toggleLayers}><Icon name="layers" size={17}/></button>
  {canFull&&<button type="button" className={btn+' ur-mapctl__full'} aria-label={full?'Exit full screen':'Full screen'} data-tip={full?'Exit full screen':'Full screen'} aria-pressed={full} onClick={toggleFull}><Icon name="fullscreen" size={16}/></button>}
 </div>;
}
