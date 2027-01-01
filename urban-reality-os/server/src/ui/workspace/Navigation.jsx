import useStore from '../../store/useMapStore';
import {AccountSection} from '../components/AccountSection';
import TopSearch from '../layout/TopSearch';
import {Tool,Panel,Icon} from './Controls';
import {applyVisualPreset} from '../../engines/MapVisualPresets';

const groups=[
 ['Explore',[['city','City overview'],['places','Saved places'],['search','Search & recents'],['time','Sky & year']]],
 ['Intelligence',[['overview','Air quality','air'],['environment','Environment','layers'],['station','Monitoring stations'],['hotspots','Pollution hotspots','status'],['emergency','Emergency layers','status']]],
 ['Digital twin',[['simulation','Simulation'],['infrastructure','Infrastructure','city'],['terrain','Terrain'],['twin','Buildings & 3D','simulation']]],
 ['Analytics',[['analytics','Air analytics'],['history','Historical trends','time'],['forecast','Forecasts','analytics'],['issues','City issues & AI','status']]],
 ['System',[['settings','Settings'],['sources','Data sources','layers'],['status','System status']]]
];
export default function Navigation({onLocationSelect,onFlyThrough,ready,onRequestLogin}){
 const page=useStore(s=>s.workspace), set=useStore(s=>s.setWorkspace), air=useStore(s=>s.aqiMode);
 const action=id=>{
   const s=useStore.getState();
   set(null);
   if(id==='search'){requestAnimationFrame(()=>document.querySelector('.ur-search input')?.focus());return}
   if(id==='simulation'){s.setAqiMode(false);s.setAppMode('simulation');return}
   if(id==='twin'){s.setDigitalTwinPanelOpen(true);return}
   if(id==='issues'){s.setActivePanel('city-issues');return}
   if(id==='terrain'){applyVisualPreset('terrain');set('environment');return}
   if(id==='fly'){onFlyThrough();return}
   if(['overview','station','forecast','history','hotspots','sources','status','analytics'].includes(id)){
     if(!air)s.setAqiMode(true);
     s.setAqiFocusHotspots(id==='hotspots');
     if(id==='forecast'||id==='hotspots')s.setAqiMapHorizon(24);
     if(id==='overview')s.setAqiMapHorizon('current');
   }
   set(id==='hotspots'?'overview':id);
 };
 const toggle=id=>page===id?set(null):action(id);
 return <>
 <nav className="os-nav" aria-label="Map navigation">
  <div className="os-brand os-surface">
   <Tool label="Open navigation" quiet icon="menu" aria-expanded={page==='menu'} onClick={()=>toggle('menu')}/>
   <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true"><path fill="#56d8ed" d="M2 9L16 2l14 7-14 7z"/><path fill="#6599ff" d="M2 14l14 7 14-7v5l-14 7-14-7z"/><path fill="#a6bfe6" d="M2 22l14 7 14-7v3l-14 7-14-7z"/></svg>
   <strong>Urban Reality <em>OS</em></strong>
  </div>
  <TopSearch onLocationSelect={onLocationSelect}/>
  <div className="os-actions os-surface">
    <Tool icon="views" label="Views" aria-pressed={page==='city'} onClick={()=>toggle('city')}/>
    <Tool icon="fly" label="Fly Through" disabled={!ready} onClick={()=>action('fly')}/>
    <Tool icon="simulation" label="Simulation" onClick={()=>action('simulation')}/>
    <Tool icon="air" label="AQI" aria-pressed={air} onClick={()=>{if(air){set(null);useStore.getState().setAqiMode(false)}else action('overview')}}/>
  </div>
 </nav>
 <div className="os-rail os-surface">
   <Tool icon="layers" label="Layers" quiet aria-pressed={page==='environment'} onClick={()=>toggle('environment')}/>
   {air?<Tool icon="station" label="Air intelligence" quiet onClick={()=>toggle('station')}/>:<Tool icon="time" label="Sky & year" quiet onClick={()=>toggle('time')}/>}
 </div>
 {page==='menu'&&<Panel title="Explore Urban Reality" icon="menu" close={()=>set(null)}>
   {groups.map(([title,links])=><section className="os-group" key={title}><h3>{title}</h3><div>{links.map(([key,label,icon])=><button key={key} onClick={()=>action(key)}><Icon name={icon||key}/>{label}</button>)}</div></section>)}
   <AccountSection onRequestLogin={()=>{set(null);onRequestLogin()}}/>
 </Panel>}
 </>
}
