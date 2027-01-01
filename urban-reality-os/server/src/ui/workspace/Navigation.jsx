import {useEffect,useState} from 'react';
import useStore from '../../store/useMapStore';
import {AccountSection} from '../components/AccountSection';
import TopSearch from '../layout/TopSearch';
import {Tool,Panel,Icon} from './Controls';
import {applyVisualPreset} from '../../engines/MapVisualPresets';
import MapEngine from '../../engines/MapEngine';
import SimulationClock from '../../simulation/SimulationClock.js';

/*
 * Global chrome: one top bar (brand, modes, search, account), one slim tool
 * rail, one map-control stack and one status line. Everything else on screen
 * is contextual and appears only when a mode or tool asks for it.
 */

const groups=[
 ['Explore',[['city','Camera views','views'],['places','Saved places'],['search','Search & recents'],['time','Sky & year']]],
 ['Intelligence',[['overview','Air quality network','air'],['environment','Environment layers','layers'],['station','Monitoring stations'],['hotspots','Pollution hotspots','alert'],['emergency','Emergency layers','shield']]],
 ['Digital twin',[['simulation','Simulation'],['infrastructure','Infrastructure','city'],['terrain','Terrain'],['twin','Buildings & 3D','cube']]],
 ['Analytics',[['analytics','Air analytics'],['history','Historical trends','time'],['forecast','Forecasts','trend'],['issues','City issues & AI','intelligence']]],
 ['System',[['settings','Settings'],['sources','Data sources','layers'],['status','System status']]]
];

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
   <svg width="30" height="30" viewBox="0 0 32 32" aria-hidden="true"><path fill="var(--ur-accent)" d="M2 9L16 2l14 7-14 7z"/><path fill="var(--ur-accent-2)" d="M2 14l14 7 14-7v5l-14 7-14-7z" opacity=".85"/><path fill="var(--ur-text-2)" d="M2 22l14 7 14-7v3l-14 7-14-7z" opacity=".55"/></svg>
   <div><strong>Urban Reality OS</strong><small>Digital twin · NCR</small></div>
  </div>
  <nav className="ur-modes" aria-label="Modes">
   {MODES.map(([id,label,icon])=><button key={id} type="button" aria-pressed={mode===id} onClick={()=>selectMode(id)}><Icon name={icon} size={17}/><span>{label}</span></button>)}
  </nav>
  <div className="ur-topbar__end">
   <TopSearch onLocationSelect={onLocationSelect}/>
   <Tool icon="bell" label={alerts?.length?`${alerts.length} air quality alerts`:'Alerts'} quiet badge={alerts?.length>0} onClick={()=>{const s=useStore.getState();leaveSimulation();if(!air)s.setAqiMode(true);s.setAqiAlertsOpen?.(true);set('overview')}}/>
   <Tool icon="settings" label="Settings" quiet aria-pressed={page==='settings'} onClick={()=>toggle('settings')}/>
   <button type="button" className="ur-avatar" aria-label={user?'Account':'Sign in'} aria-pressed={page==='menu'} onClick={()=>toggle('menu')}>
    {user?.name||user?.email?<span>{String(user.name||user.email).trim().charAt(0).toUpperCase()}</span>:<Icon name="user" size={17}/>}
   </button>
  </div>
 </header>

 <nav className="ur-rail" aria-label="Tools">
  <RailButton icon="layers" label="Layers" active={['environment','infrastructure','emergency'].includes(page)} onClick={()=>toggle('environment')}/>
  <RailButton icon="places" label="Places" active={page==='places'} onClick={()=>toggle('places')}/>
  <RailButton icon="views" label="Views" active={page==='city'} onClick={()=>toggle('city')}/>
  <RailButton icon="time" label="Sky" active={page==='time'} onClick={()=>toggle('time')}/>
  <RailButton icon="station" label="Stations" active={page==='overview'} onClick={()=>toggle('overview')}/>
  <RailButton icon="intelligence" label="Issues" onClick={()=>action('issues')}/>
  <span className="ur-rail__spacer"/>
  <RailButton icon="apps" label="All tools" active={page==='menu'} onClick={()=>toggle('menu')}/>
 </nav>

 <MapControls onFlyThrough={onFlyThrough} ready={ready} layersOpen={['environment','infrastructure','emergency'].includes(page)} toggleLayers={()=>toggle('environment')}/>
 <StatusBar/>

 {page==='menu'&&<Panel title="All tools" subtitle="Every Urban Reality OS workspace" icon="apps" close={()=>set(null)}>
   {groups.map(([title,links])=><section className="os-group" key={title}><h3>{title}</h3><div>{links.map(([key,label,icon])=><button key={key} onClick={()=>action(key)}><Icon name={icon||key}/>{label}</button>)}</div></section>)}
   <AccountSection onRequestLogin={()=>{set(null);onRequestLogin()}}/>
 </Panel>}
 </>
}

function RailButton({icon,label,active,onClick}){
 return <button type="button" className="ur-rail__btn" aria-pressed={!!active} aria-label={label} title={label} onClick={onClick}><Icon name={icon} size={19}/><span>{label}</span></button>
}

/* ── Map controls: compass, zoom, 3D, layers, locate, tour ── */
function useMapView(){
 const ready=useStore(s=>s.mapReady);
 const [view,setView]=useState({bearing:0,pitch:0,zoom:0});
 useEffect(()=>{
   const map=ready&&MapEngine.getMap();
   if(!map)return;
   const sync=()=>setView({bearing:map.getBearing(),pitch:map.getPitch(),zoom:map.getZoom()});
   sync();
   map.on('rotate',sync);map.on('pitch',sync);map.on('zoomend',sync);
   return ()=>{map.off('rotate',sync);map.off('pitch',sync);map.off('zoomend',sync)};
 },[ready]);
 return view;
}
const motionOk=()=>!matchMedia('(prefers-reduced-motion: reduce)').matches;
function ease(opts){const map=MapEngine.getMap();if(!map)return;motionOk()?map.easeTo({...opts,duration:500}):map.jumpTo(opts)}

function MapControls({onFlyThrough,ready,layersOpen,toggleLayers}){
 const {bearing,pitch}=useMapView();
 const cesium=useStore(s=>s.cesiumActive);
 const [locating,setLocating]=useState(false);
 if(cesium)return null;
 const is3d=pitch>5;
 const locate=()=>{
   if(!navigator.geolocation)return useStore.getState().setNotification?.('Location is not available in this browser.');
   setLocating(true);
   navigator.geolocation.getCurrentPosition(p=>{
     setLocating(false);
     const map=MapEngine.getMap();
     const o={center:[p.coords.longitude,p.coords.latitude],zoom:15};
     if(map)motionOk()?map.flyTo({...o,duration:1200}):map.jumpTo(o);
   },()=>{setLocating(false);useStore.getState().setNotification?.('Location permission was not granted.')},{timeout:10000});
 };
 return <div className="ur-mapctl" aria-label="Map controls">
  <button type="button" className="ur-mapctl__btn ur-compass" aria-label="Reset north" title="Reset north" onClick={()=>ease({bearing:0})}>
   <span style={{transform:`rotate(${-bearing}deg)`}}><Icon name="north" size={16}/><b>N</b></span>
  </button>
  <div className="ur-mapctl__group">
   <button type="button" className="ur-mapctl__btn" aria-label="Zoom in" title="Zoom in" onClick={()=>MapEngine.getMap()?.zoomIn()}><Icon name="plus"/></button>
   <button type="button" className="ur-mapctl__btn" aria-label="Zoom out" title="Zoom out" onClick={()=>MapEngine.getMap()?.zoomOut()}><Icon name="min"/></button>
  </div>
  <button type="button" className="ur-mapctl__btn ur-mapctl__3d" aria-pressed={is3d} title={is3d?'Switch to 2D':'Switch to 3D'} onClick={()=>ease({pitch:is3d?0:58})}>{is3d?'3D':'2D'}</button>
  <div className="ur-mapctl__group">
   <button type="button" className="ur-mapctl__btn" aria-label="Layers" title="Layers" aria-pressed={layersOpen} onClick={toggleLayers}><Icon name="layers"/></button>
   <button type="button" className="ur-mapctl__btn" aria-label="Fly through city" title="Fly through city" disabled={!ready} onClick={onFlyThrough}><Icon name="fly"/></button>
   <button type="button" className="ur-mapctl__btn" aria-label="Show my location" title="Show my location" aria-busy={locating} onClick={locate}><Icon name="locate"/></button>
  </div>
 </div>;
}

/* ── Status line: scale bar + pointer coordinates (+ terrain elevation when available) ── */
const NICE=[1,2,5,10,20,50,100,200,500,1000,2000,5000,10000,20000,50000,100000,200000,500000,1000000];
function scaleFor(lat,zoom,maxPx=110){
 const mpp=40075016.686*Math.abs(Math.cos(lat*Math.PI/180))/Math.pow(2,zoom+9);
 const meters=NICE.filter(n=>n/mpp<=maxPx).pop()||1;
 return {px:Math.round(meters/mpp),label:meters>=1000?meters/1000+' km':meters+' m'};
}
function StatusBar(){
 const ready=useStore(s=>s.mapReady);
 const cesium=useStore(s=>s.cesiumActive);
 const [state,setState]=useState(null);
 useEffect(()=>{
   const map=ready&&MapEngine.getMap();
   if(!map)return;
   let pointer=null,raf=0;
   const update=()=>{
     raf=0;
     const c=map.getCenter();
     const p=pointer||c;
     let elev=null;
     try{if(map.getTerrain?.())elev=map.queryTerrainElevation?.(p)}catch{/* no terrain */}
     setState({lat:p.lat,lng:p.lng,elev:Number.isFinite(elev)?elev:null,scale:scaleFor(c.lat,map.getZoom())});
   };
   const schedule=()=>{if(!raf)raf=requestAnimationFrame(update)};
   const move=e=>{pointer=e.lngLat;schedule()};
   const leave=()=>{pointer=null;schedule()};
   update();
   map.on('mousemove',move);map.on('mouseout',leave);map.on('move',schedule);
   return ()=>{cancelAnimationFrame(raf);map.off('mousemove',move);map.off('mouseout',leave);map.off('move',schedule)};
 },[ready]);
 if(!state||cesium)return null;
 const ns=state.lat>=0?'N':'S',ew=state.lng>=0?'E':'W';
 return <>
  <div className="ur-scale" aria-label={'Map scale '+state.scale.label}><span>{state.scale.label}</span><i style={{width:state.scale.px}}/></div>
  <output className="ur-coords" aria-live="off">
   <Icon name="locate" size={14}/>
   <span>{Math.abs(state.lat).toFixed(4)}° {ns}</span>
   <span>{Math.abs(state.lng).toFixed(4)}° {ew}</span>
   {state.elev!=null&&<span><Icon name="terrain" size={13}/>{Math.round(state.elev)} m</span>}
  </output>
 </>;
}
