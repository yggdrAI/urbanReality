import {Panel,Tool,Tabs,Icon,AirTime,Stat,Section,Pill} from './Controls';
import MapTools from '../../engines/MapToolsEngine';
import {OPEN_DATA,setOpenData,subscribeOpenData} from '../../engines/OpenDataLayers';
import DataSources from './DataSources';
import {Donut} from './Charts';
import {applyVisualPreset} from '../../engines/MapVisualPresets';
import {applyCityFidelity,applyMapDimension} from '../../engines/DigitalTwinEngine';
import {MAP_KEY_STATUS} from '../../constants/mapConstants';
import TimeSlider from '../../components/TimeSlider';
import { useEffect, useMemo, useState } from 'react';
import PerformanceManager from '../../core/PerformanceManager';
import MapEngine from '../../engines/MapEngine';
import useStore from '../../store/useMapStore';
import { useShallow } from 'zustand/react/shallow';
import PanelBoundary from './PanelBoundary';
import { summarize } from './metrics';
import { readSavedPlaces } from '../../utils/savedPlaces';
import { categoryColorFromAqi, categoryNameFromAqi } from '../../adapters/aqiForecastAdapter';

const pages = {
  time:['Sky & year','Lighting and projection year','time'],
  city:['Camera views','Frame the city from preset heights','views'],
  analytics:['City analytics','Delhi NCR · air quality network','analytics'],
  environment:['Layers','Data overlays on the map','layers'],
  infrastructure:['Infrastructure','City facilities and networks','city'],
  emergency:['Emergency layers','Hazards and response coverage','shield'],
  places:['Saved places','Locations you pinned','places'],
  settings:['Settings','Rendering, privacy and data sources','settings'],
};
const presets = [
  ['Region',7,0,'map'],['City',11,25,'city'],['Neighbourhood',15,48,'home'],['Street',18,65,'road'],['Bird’s-eye',16,0,'views']
];
const state = useStore.getState;
function focus(center,zoom,pitch=35) {
  const map=MapEngine.getMap();
  if (!map) return;
  const options={center:center || map.getCenter(),zoom,pitch,bearing:0};
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) map.jumpTo(options);
  else map.flyTo({...options,duration:1300,curve:1.35});
}

export function TourBar({control,exit}) {
  const [paused,setPaused]=useState(false);
  return <div className="ur-tour ur-glass" role="group" aria-label="City tour">
    <button onClick={()=>{control(paused?'resume':'pause');setPaused(!paused)}}>{paused?'Resume':'Pause'}</button>
    <select aria-label="Tour speed" defaultValue="1" onChange={e=>control('speed',Number(e.target.value))}>
      {[0.5,1,1.5,2].map(x=><option key={x} value={x}>{x}×</option>)}
    </select>
    <Tool icon="reset" label="Reset view" onClick={()=>control('reset')}/>
    <Tool icon="close" label="Exit tour" onClick={exit}/>
  </div>;
}

/* ── Analytics overview (Overview reference) ─────────────────────────── */
const fmtIST=d=>d?d.toLocaleString('en-IN',{timeZone:'Asia/Kolkata',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})+' IST':'Unknown time';
function Analytics() {
  const surface=useStore(s=>s.aqiMapSurface);
  const horizon=useStore(s=>s.aqiMapHorizon);
  const enabled=useStore(s=>s.aqiMode);
  const fire=useStore(s=>s.aqiFireDetectionCount);
  const {rows,bins,mean}=useMemo(()=>summarize(surface,horizon),[surface,horizon]);
  const [question,ask]=useState('rank');
  if(!enabled) return <button className="ur-btn ur-btn--primary" onClick={()=>state().setAqiMode(true)}>Load Delhi NCR stations</button>;
  if(!surface) return <p role="status">Waiting for the NCR station network. Check the AQI service if this persists.</p>;
  const pairs=rows.flatMap(r=>{
    const current=r.station.current_aqi;
    const base=Date.parse(r.station.timestamp);
    if(!Number.isFinite(current)||!r.date||!Number.isFinite(base)||Math.abs(r.date.getTime()-base-horizon*3600000)>1800000) return [];
    return [{...r,delta:r.value-current}];
  }).sort((a,b)=>b.delta-a.delta);
  const ranked=question==='rise'?pairs.filter(x=>x.delta>0):rows;
  const worst=rows[0];
  const meanColor=categoryColorFromAqi(mean);
  const observed=rows.filter(r=>r.kind==='Observation').length;
  return <>
    <div className="ur-hero__label"><span>{surface.location||'Delhi NCR'} · {horizon==='current'?'Latest available':'Forecast +'+horizon+' h'}</span>{surface.generated_at&&<small>{fmtIST(new Date(surface.generated_at))}</small>}</div>
    <div className="ur-kpis">
      <Stat label="AQI (mean)" value={mean==null?'—':Math.round(mean)} tone={meanColor} hint={categoryNameFromAqi(mean)||'—'}/>
      <Stat label="Stations" value={rows.length} unit={'/ '+surface.stations.length} hint="with a value"/>
      <Stat label="Highest" value={worst?Math.round(worst.value):'—'} tone={worst?categoryColorFromAqi(worst.value):undefined} hint={worst?.station?.name||'—'}/>
      <Stat label="Fire detections" value={fire==null?'—':fire} hint="NASA FIRMS feed"/>
    </div>
    <AirTime/>
    <Section title="AQI distribution" aside={<small>{rows.length} stations · India AQI</small>}>
      <div className="ur-dist">
        <Donut segments={bins.map(b=>({name:b.name,count:b.count,color:b.color}))} center={mean==null?'—':Math.round(mean)} caption="Mean AQI" size={124}/>
        <ul>{bins.map(b=><li key={b.name}><i style={{background:b.color}}/><span>{b.name}</span><b>{rows.length?Math.round(100*b.count/rows.length):0}%</b></li>)}</ul>
      </div>
    </Section>
    <p className="ur-note">Unweighted mean across stations with a value, including estimates and historical readings ({observed} live CPCB observations). Missing readings are excluded.</p>
    <Section title="Stations" aside={<select aria-label="Station comparison" value={question} onChange={e=>ask(e.target.value)} style={{width:'auto',padding:'4px 8px',fontSize:12}}>
        <option value="rank">Highest AQI</option>
        <option value="rise">Projected to rise</option>
      </select>}>
      {question==='rise' && horizon==='current' && <p>Select a future horizon on the timeline to compare against the latest reading.</p>}
      {!ranked.length && <p>No matching station values.</p>}
      <div className="ur-rank">{ranked.slice(0,10).map(({station:s,value,date,kind,category,delta},i)=>
        <button key={s.station_id} onClick={()=>{
          state().setAqiForecastStationId(s.station_id);state().setAqiIntelligenceOpen(true);
          focus([s.longitude,s.latitude],13);
        }}><em>{String(i+1).padStart(2,'0')}</em><span><b>{s.name}</b><small>{category} · {kind} · {fmtIST(date)}</small></span>
        <strong style={{color:categoryColorFromAqi(value)}}>{value.toFixed(0)}{delta!=null&&<small style={{display:'block',fontSize:11,color:'var(--ur-warn)'}}>+{delta.toFixed(1)}</small>}</strong></button>)}</div>
    </Section>
    <small className="ur-note">Sources as reported per station: {[...new Set(rows.map(r=>r.source))].slice(0,4).join(' · ')||'—'}</small>
  </>;
}

/* ── Layers (Environment reference) ───────────────────────────────────── */
const AIR=[
  ['Stations','AQI stations','ncr-aqi-surface-circles','circle'],
  ['Heatmap','AQI heatmap','ncr-aqi-surface-heat','heatmap'],
  ['HexSurface','H3 AQI surface'],
  ['Hex3d','3D hexagons'],
];
const FIRE=[
  ['NasaFire','Fire detections (NASA)','nasa-firms-points','circle'],
  ['SmokeAerosol','Smoke / aerosol','nasa-aerosol-circles','circle'],
  ['WindTransport','Wind transport paths','nasa-fire-transport-lines','line'],
  ['FireInfluence','Station fire influence','nasa-fire-influence-circles','circle'],
];
const METRICS={wind:'Wind (10 m)',co2:'CO₂ emissions',o2:'Oxygen index'};
const TERRAIN={elevation:'Terrain / elevation',heat:'Urban heat',green:'Green cover',hillshade:'Hillshade'};
const CITY={hospitals:'Hospitals',schools:'Schools',policeStations:'Police stations',fireStations:'Fire stations',drainage:'Drainage',traffic:'Live traffic'};
const HAZARD={floodDepth:'Flood depth',nasaEvents:'NASA natural events'};
const SAVED_KEY='ur.layerSets';

function useAirLayers(){
  // useShallow: a fresh object from the selector on every render makes zustand 5 loop forever and crash the app.
  return useStore(useShallow(s=>Object.fromEntries([...AIR,...FIRE].map(([k])=>[k,!!s['aqiMapShow'+k]]))));
}

/** One opacity for every visible map layer of a group (MapLibre paint opacity). */
function GroupOpacity({entries,air,label}){
  const [value,setValue]=useState(1);
  const targets=entries.filter(([k,,id])=>air[k]&&id);
  useEffect(()=>{
    const map=MapEngine.getMap();
    if(!map||!targets.length)return;
    const apply=()=>targets.forEach(([,,id,type])=>{try{if(map.getLayer(id))map.setPaintProperty(id,type+'-opacity',value)}catch{/* layer reloading */}});
    apply();map.on('styledata',apply);
    return ()=>map.off('styledata',apply);
  },[value,targets.map(t=>t[0]).join()]); // eslint-disable-line react-hooks/exhaustive-deps
  if(!targets.length)return null;
  return <div className="ur-row ur-layer__opacity"><span>Opacity</span>
    <input className="ur-range" aria-label={label+' opacity'} type="range" min="0.1" max="1" step=".02" value={value} style={{'--filled':(value-0.1)/0.9*100+'%'}} onChange={e=>setValue(Number(e.target.value))}/>
    <output>{Math.round(value*100)}%</output></div>;
}

function Check({checked,onChange,children}){
  return <div className="ur-layer"><label><input className="ur-check" type="checkbox" checked={!!checked} onChange={e=>onChange(e.target.checked)}/>{children}</label></div>;
}

function Group({title,icon,tone,count,children,defaultOpen=true}){
  const [initiallyOpen]=useState(()=>defaultOpen||count>0);
  return <details className="ur-layergroup" style={{'--tone':tone}} open={initiallyOpen||undefined}>
    <summary><Icon name={icon} size={16}/><h3>{title}</h3>{count>0&&<span className="ur-count" data-on>{count}</span>}<Icon name="chevron" size={13}/></summary>
    <div className="ur-layergroup__body">{children}</div>
  </details>;
}

function snapshot(){
  const s=state();
  return {
    air:Object.fromEntries([...AIR,...FIRE].map(([k])=>[k,!!s['aqiMapShow'+k]])),
    metric:s.environmentLayer?.activeSubLayer||null,
    terrain:{...s.terrainSubLayers},
    layers:Object.fromEntries([...Object.keys(CITY),...Object.keys(HAZARD),'flood','airQuality','aqi'].map(k=>[k,!!s.layers?.[k]])),
  };
}
function restore(set){
  const s=state();
  const anyAir=Object.values(set.air||{}).some(Boolean);
  if(anyAir&&!s.aqiMode)s.setAqiMode(true);
  for(const [k,on] of Object.entries(set.air||{}))s['setAqiMapShow'+k]?.(!!on);
  if((set.metric||null)!==(s.environmentLayer?.activeSubLayer||null))s.activateEnvironmentLayer(set.metric||null);
  if(set.terrain){if(Object.values(set.terrain).some(Boolean))applyVisualPreset('terrain');s.setTerrainSubLayers(prev=>({...prev,...set.terrain}))}
  if(set.layers)s.setLayers(p=>({...p,...set.layers}));
}
const readSets=()=>{try{return JSON.parse(localStorage.getItem(SAVED_KEY)||'[]')}catch{return []}};

function SavedSets({total}){
  const [sets,setSets]=useState(readSets);
  const [name,setName]=useState('');
  const persist=next=>{setSets(next);try{localStorage.setItem(SAVED_KEY,JSON.stringify(next))}catch{/* storage full */}};
  return <div className="ur-saved">
    <form className="ur-saved__new" onSubmit={e=>{e.preventDefault();const label=name.trim()||`Layer set ${sets.length+1}`;persist([{id:Date.now(),name:label,set:snapshot()},...sets].slice(0,12));setName('')}}>
      <input aria-label="Name for this layer set" placeholder={total?`Save the ${total} active layers as…`:'Turn some layers on, then save them'} value={name} onChange={e=>setName(e.target.value)}/>
      <button type="submit" className="ur-btn" disabled={!total}><Icon name="save" size={15}/>Save</button>
    </form>
    {!sets.length&&<p>Saved layer sets appear here, stored in this browser.</p>}
    {sets.map(x=><div className="ur-saved__row" key={x.id}>
      <button className="ur-result" onClick={()=>restore(x.set)}>{x.name}<small>{Object.values(x.set.air||{}).filter(Boolean).length+Object.values(x.set.terrain||{}).filter(Boolean).length+Object.values(x.set.layers||{}).filter(Boolean).length+(x.set.metric?1:0)} layers · apply</small></button>
      <button className="os-tool" aria-label={'Delete '+x.name} title="Delete" onClick={()=>persist(sets.filter(y=>y.id!==x.id))}><Icon name="close" size={15}/></button>
    </div>)}
  </div>;
}

const STYLES={reality:['Terrain','terrain'],terrain:['Topo','map'],night:['Dark','cloud'],satellite:['Satellite','map'],environment:['Air','air']};
const FIDELITY=[['standard','Standard','MapLibre 3D buildings'],['realistic','Photoreal','Google 3D Tiles in Cesium'],['immersive','Immersive','Photoreal with atmosphere']];

/* Public satellite and open datasets (key-free). Each row credits its source. */
function useOpenData(){
  const [st,setSt]=useState({on:[],status:{}});
  useEffect(()=>subscribeOpenData(setSt),[]);
  return st;
}
function OpenDataGroup({view}){
  const {on,status}=useOpenData();
  const rows=Object.entries(OPEN_DATA).filter(([k])=>view==='all'||on.includes(k));
  if(!rows.length)return null;
  return <Group title="Open data (satellite)" icon="map" tone="#a78bfa" count={on.length} defaultOpen={false}>
    {rows.map(([k,d])=><div key={k} className="ur-opendata">
      <Check checked={on.includes(k)} onChange={v=>setOpenData(k,v)}>{d.label}</Check>
      <small className="ur-opendata__src">{d.hint}. {d.source}{d.date?`, ${d.date()}`:''} · {d.licence}
        {status[k]==='loading'&&<em> · loading</em>}
        {status[k]==='error'&&<em className="ur-opendata__err"> · no data here right now</em>}</small>
    </div>)}
  </Group>;
}

const FAC_SRC={'osm-proxy':'Live OpenStreetMap (via backend)','osm-direct':'Live OpenStreetMap (Overpass)',sample:'Sample list only: live OpenStreetMap did not answer',none:'No facility data for this area yet'};
function FacilitySource(){
  const [src,setSrc]=useState('none');
  useEffect(()=>{
    let engine=null,live=true;
    const read=()=>{if(live&&engine)setSrc(engine.getFacilitySource?.()||'none')};
    import('../../engines/DataEngine').then(m=>{engine=m.default;read()}).catch(()=>{});
    const t=setInterval(read,4000);
    return ()=>{live=false;clearInterval(t)};
  },[]);
  return <small className="ur-opendata__src" style={{marginLeft:0}}>Source: {FAC_SRC[src]||src}{src.startsWith('osm')?' · ODbL':''}</small>;
}

function BaseMap(){
  const preset=useStore(s=>s.visualPreset);
  const dimension=useStore(s=>s.mapDimension)||'3d';
  const fidelity=useStore(s=>s.cityFidelity)||'standard';
  const note=m=>state().setNotification?.(m);
  const needsGoogle=!MAP_KEY_STATUS.google3d;
  const [contours,setContours]=useState(()=>MapTools.isContoursOn());
  return <details className="ur-layergroup ur-basemap">
    <summary><Icon name="cube" size={16}/><h3>Map &amp; rendering</h3><small>{dimension.toUpperCase()} · {(STYLES[preset||'reality']||STYLES.reality)[0]}</small><Icon name="chevron" size={13}/></summary>
    <div className="ur-layergroup__body">
      <div className="ur-field-row"><span>View</span>
        <div className="ur-seg" role="group" aria-label="Map view">{['2d','3d'].map(d=><button key={d} aria-pressed={dimension===d} onClick={()=>applyMapDimension(d)}>{d.toUpperCase()}</button>)}</div>
      </div>
      <div className="ur-field-row"><span>Style</span>
        <div className="ur-seg ur-seg--wrap" role="group" aria-label="Map style">{Object.entries(STYLES).map(([id,[label]])=>{
          const off=id==='satellite'&&!MAP_KEY_STATUS.maptiler;
          return <button key={id} aria-pressed={id===(preset||'reality')} disabled={off} title={off?'Satellite imagery needs a MapTiler key (VITE_MAPTILER_KEY)':undefined} onClick={()=>applyVisualPreset(id)}>{label}</button>})}</div>
      </div>
      <div className="ur-field-row"><span>Buildings</span>
        <div className="ur-seg" role="group" aria-label="Building realism">{FIDELITY.map(([id,label,hint])=>
          <button key={id} aria-pressed={fidelity===id} disabled={dimension==='2d'} title={hint+(id!=='standard'&&needsGoogle?' (needs VITE_GOOGLE_MAPS_API_KEY)':'')} onClick={async()=>{
            const r=await applyCityFidelity(id);
            if(r?.tiles==='no_api_key')note('Photorealistic 3D needs a Google Maps Platform key (VITE_GOOGLE_MAPS_API_KEY). Showing the Cesium globe instead.');
          }}>{label}</button>)}</div>
      </div>
      <Check checked={contours} onChange={async on=>{setContours(on);await MapTools.setContours(on)}}>Contour lines <span className="ur-layer__hint">from terrain, no key needed</span></Check>
      {(needsGoogle||!MAP_KEY_STATUS.maptiler)&&<p className="ur-note">{!MAP_KEY_STATUS.maptiler?'No MapTiler key: free OpenFreeMap buildings and AWS terrain in use, satellite off. ':''}{needsGoogle?'Photoreal buildings need a Google Maps key.':''}</p>}
    </div>
  </details>;
}

function Layers({page}) {
  const layers=useStore(s=>s.layers);
  const metric=useStore(s=>s.environmentLayer?.activeSubLayer);
  const terrain=useStore(s=>s.terrainSubLayers)||{};
  const air=useAirLayers();
  const [view,setView]=useState('all');
  const show=on=>view==='all'||on;

  const cityKeys=page==='emergency'?['fireStations','hospitals']:Object.keys(CITY);
  const hazardKeys=page==='infrastructure'?[]:Object.keys(HAZARD);
  const count=list=>list.filter(Boolean).length;
  const airCount=count(AIR.map(([k])=>air[k]))+(layers.airQuality?1:0);
  const fireCount=count(FIRE.map(([k])=>air[k]));
  const envCount=count(Object.keys(TERRAIN).map(k=>terrain[k]))+(metric?1:0)+(layers.flood?1:0);
  const cityCount=count(cityKeys.map(k=>layers[k]));
  const hazardCount=count(hazardKeys.map(k=>layers[k]));
  const env=page==='environment';
  const total=(env?airCount+fireCount+envCount:0)+cityCount+hazardCount;

  const airToggle=(k,on)=>{if(on&&!state().aqiMode)state().setAqiMode(true);state()['setAqiMapShow'+k](on)};
  const simple=(keys,names)=>keys.filter(k=>show(layers[k])).map(k=><Check key={k} checked={layers[k]} onChange={()=>state().toggleLayer(k)}>{names[k]}</Check>);

  return <div className="os-layers">
    <Tabs label="Layer view" value={view} select={setView} items={{all:'All',active:'Active',saved:'Saved'}} counts={{active:total}}/>
    {view==='saved'?<SavedSets total={total}/>:<>
    {env&&<>
      {(view==='all'||airCount>0)&&<Group title="Air Quality" icon="air" tone="#22d3ee" count={airCount}>
        {AIR.filter(([k])=>show(air[k])).map(([k,label])=><Check key={k} checked={air[k]} onChange={on=>airToggle(k,on)}>{label}</Check>)}
        {show(layers.airQuality)&&<Check checked={layers.airQuality} onChange={()=>state().setLayers(p=>({...p,airQuality:!p.airQuality,aqi:!p.airQuality}))}>City AQI overlay</Check>}
        <GroupOpacity entries={AIR} air={air} label="Air quality layers"/>
      </Group>}
      {(view==='all'||fireCount>0)&&<Group title="Fire & Smoke" icon="flame" tone="#f97316" count={fireCount}>
        {FIRE.filter(([k])=>show(air[k])).map(([k,label])=><Check key={k} checked={air[k]} onChange={on=>airToggle(k,on)}>{label}</Check>)}
        <GroupOpacity entries={FIRE} air={air} label="Fire and smoke layers"/>
      </Group>}
      {(view==='all'||envCount>0)&&<Group title="Environment" icon="environment" tone="#22c55e" count={envCount}>
        {Object.entries(METRICS).filter(([k])=>show(metric===k)).map(([k,label])=><Check key={k} checked={metric===k} onChange={on=>state().activateEnvironmentLayer(on?k:null)}>{label}</Check>)}
        {show(layers.flood)&&<Check checked={layers.flood} onChange={()=>state().toggleLayer('flood')}>Flood risk <span className="ur-layer__hint">scenario</span></Check>}
        {Object.entries(TERRAIN).filter(([k])=>show(terrain[k])).map(([k,label])=><Check key={k} checked={terrain[k]} onChange={on=>{if(on)applyVisualPreset('terrain');state().setTerrainSubLayers(prev=>({...prev,[k]:on}))}}>{label}</Check>)}
      </Group>}
    </>}
    {(view==='all'||cityCount>0)&&<Group title="City & facilities" icon="city" tone="#38bdf8" count={cityCount} defaultOpen={page!=='environment'}>{simple(cityKeys,CITY)}<FacilitySource/></Group>}
    {hazardKeys.length>0&&(view==='all'||hazardCount>0)&&<Group title="Hazards" icon="shield" tone="#60a5fa" count={hazardCount} defaultOpen={page!=='environment'}>{simple(hazardKeys,HAZARD)}</Group>}
    <OpenDataGroup view={view}/>
    {view==='active'&&total===0&&<p>No layers are on. Switch to All to choose some.</p>}
    {view==='all'&&<BaseMap/>}
    </>}
  </div>
}

export function Workspace({page,setPage}) {
  return <PanelBoundary name={pages[page]?.[0]} resetKey={page} onClose={()=>setPage(null)}><WorkspacePanel page={page} setPage={setPage}/></PanelBoundary>;
}

function WorkspacePanel({page,setPage}) {
  const safe=useStore(s=>s.safeMode);
  const cesium=useStore(s=>s.cesiumActive);
  const close=()=>setPage(null);
  if(!pages[page])return null;
  const [title,subtitle,icon]=pages[page];
  const saved=page==='places'?readSavedPlaces():[];
  const side=page==='analytics'?'right':'left';
  return <Panel key={page} title={title} subtitle={subtitle} icon={icon} close={close} side={side} wide={page==='analytics'}>
      {page==='time'&&<TimeSlider forceSky/>}
      {page==='city' && <>
        {cesium?<p>Switch to standard fidelity in Digital Twin for MapLibre camera presets.</p>:<div className="ur-grid">{presets.map(([name,z,p,ic])=><button key={name} onClick={()=>focus(null,z,p)}><Icon name={ic}/>{name}</button>)}</div>}
        <button className="ur-result" onClick={()=>{close();state().setDigitalTwinPanelOpen(true)}}>Digital twin · 2D / 3D and terrain<small>Fidelity, buildings and photorealistic tiles</small></button>
        <button className="ur-result" onClick={()=>{state().setAqiMode(true);setPage('analytics')}}>Delhi NCR · city analytics<small>Station distribution and rankings</small></button>
        <button className="ur-result" onClick={()=>setPage('environment')}>Environmental layers<small>Air, fire, terrain and hazards</small></button>
      </>}
      {page==='analytics' && <Analytics/>}
      {['infrastructure','environment','emergency'].includes(page) && <Layers page={page}/>}
      {page==='places' && (saved.length?saved.map(s=><button className="ur-result" key={s.id} onClick={()=>{focus(s.coordinates,15);close()}}>{s.name}<small>{s.type||'Saved place'} · {Number(s.coordinates?.[1]).toFixed(4)}°, {Number(s.coordinates?.[0]).toFixed(4)}°</small></button>):<p>Save a location on the map to revisit it here.</p>)}
      {page==='settings' && <>
        <label><input type="checkbox" checked={safe} onChange={()=>{state().setSafeMode(!safe);PerformanceManager.setSafeMode(!safe)}}/>Safe rendering mode</label>
        <p>Use the system reduced-motion preference to suppress camera flights and interface transitions.</p>
        <div className="ur-actions" style={{justifyContent:'flex-start'}}><button className="ur-btn" onClick={()=>{localStorage.removeItem('recentSearches');state().setNotification('Search history cleared.')}}>Clear recent searches</button></div>
        <Section title="Data sources"><DataSources/></Section>
        <Section title="About"><Pill>Urban Reality OS</Pill></Section>
      </>}
  </Panel>;
}
