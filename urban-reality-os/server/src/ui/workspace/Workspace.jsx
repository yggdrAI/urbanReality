import {Panel,Tool,Tabs,Icon,AirTime,Stat,Section,Pill} from './Controls';
import {Donut} from './Charts';
import {applyVisualPreset} from '../../engines/MapVisualPresets';
import TimeSlider from '../../components/TimeSlider';
import { useEffect, useMemo, useState } from 'react';
import PerformanceManager from '../../core/PerformanceManager';
import MapEngine from '../../engines/MapEngine';
import useStore from '../../store/useMapStore';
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
  settings:['Settings','Rendering and privacy','settings'],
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
      <div className="ur-rank">{ranked.slice(0,10).map(({station:s,value,date,source,kind,category,delta},i)=>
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
  ['Stations','Monitoring stations','ncr-aqi-surface-circles','circle'],
  ['Heatmap','AQI heatmap','ncr-aqi-surface-heat','heatmap','linear-gradient(90deg,#22c55e,#eab308,#f97316,#ef4444,#a855f7)'],
  ['HexSurface','H3 AQI surface'],
  ['Hex3d','3D hexagons'],
];
const FIRE=[
  ['NasaFire','Fire detections (NASA FIRMS)','nasa-firms-points','circle'],
  ['SmokeAerosol','Smoke / aerosol proxy','nasa-aerosol-circles','circle'],
  ['WindTransport','Wind transport paths','nasa-fire-transport-lines','line'],
  ['FireInfluence','Station fire influence','nasa-fire-influence-circles','circle'],
];
const CITY={hospitals:'Hospitals',schools:'Schools',policeStations:'Police stations',fireStations:'Fire stations',drainage:'Drainage',traffic:'Live traffic',airQuality:'Air quality overlay'};
const HAZARD={flood:'Flood scenario',floodDepth:'Flood depth',nasaEvents:'NASA events',windAdvection:'Wind advection',co2Emissions:'CO₂ emissions'};
const TERRAIN={heat:'Urban heat',elevation:'Terrain / elevation',green:'Green cover',hillshade:'Hillshade'};

function useAirLayers(){
  return useStore(s=>Object.fromEntries([...AIR,...FIRE].map(([k])=>[k,!!s['aqiMapShow'+k]])));
}

function Overlay({entry:[key,label,id,type,swatch],checked}) {
  const [opacity,setOpacity]=useState(null);
  useEffect(()=>{
    const map=MapEngine.getMap();
    if(!map || !checked || !id) return;
    const apply=()=>{
      if(!map.getLayer(id))return;
      if(opacity!=null) map.setPaintProperty(id,type+'-opacity',opacity);
    };
    apply();map.on('style.load',apply);
    return ()=>map.off('style.load',apply);
  },[checked,id,type,opacity]);
  const toggle=on=>{
    if(on&&!state().aqiMode)state().setAqiMode(true);
    state()['setAqiMapShow'+key](on);
  };
  const value=opacity??1;
  return <div className="ur-layer">
    <label><input className="ur-check" type="checkbox" checked={checked} onChange={e=>toggle(e.target.checked)}/>{label}{swatch&&<i className="ur-layer__swatch" style={{background:swatch}}/>}</label>
    {checked && id && <div className="ur-row"><span>Opacity</span><input className="ur-range" aria-label={label+' opacity'} type="range" min="0" max="1" step=".05" value={value} style={{'--filled':value*100+'%'}} onChange={e=>setOpacity(Number(e.target.value))}/><output>{Math.round(value*100)}%</output>
    <button onClick={()=>{const map=MapEngine.getMap();if(map?.getLayer(id))map.moveLayer(id)}} title="Draw above other layers">Front</button></div>}
  </div>;
}

function Group({title,icon,tone,count,children}){
  return <section className="ur-layergroup" style={{'--tone':tone}}>
    <header><Icon name={icon}/><h3>{title}</h3><span className="ur-count" data-on={count>0||undefined}>{count}</span></header>
    {children}
  </section>;
}

function Layers({page}) {
  const layers=useStore(s=>s.layers);
  const preset=useStore(s=>s.visualPreset);
  const metric=useStore(s=>s.environmentLayer?.activeSubLayer);
  const terrain=useStore(s=>s.terrainSubLayers);
  const air=useAirLayers();
  const [filter,search]=useState('');
  const [view,setView]=useState('all');
  const match=text=>text.toLowerCase().includes(filter.trim().toLowerCase());
  const show=(label,on)=>match(label)&&(view==='all'||on);

  const cityKeys=page==='emergency'?['fireStations','hospitals']:Object.keys(CITY);
  const hazardKeys=page==='infrastructure'?[]:Object.keys(HAZARD).filter(k=>page!=='emergency'||['flood','floodDepth','nasaEvents'].includes(k));
  const count=list=>list.filter(Boolean).length;
  const airCount=count(AIR.map(([k])=>air[k]));
  const fireCount=count(FIRE.map(([k])=>air[k]));
  const envCount=count(Object.keys(TERRAIN).map(k=>terrain[k]))+(metric?1:0);
  const cityCount=count(cityKeys.map(k=>layers[k]));
  const hazardCount=count(hazardKeys.map(k=>layers[k]));
  const total=(page==='environment'?airCount+fireCount+envCount:0)+cityCount+hazardCount;

  const cityToggle=k=>k==='airQuality'?state().setLayers(p=>({...p,airQuality:!p.airQuality,aqi:!p.airQuality})):state().toggleLayer(k);
  const simple=(keys,names)=>keys.filter(k=>show(names[k],layers[k])).map(k=><div className="ur-layer" key={k}><label><input className="ur-check" type="checkbox" checked={!!layers[k]} onChange={()=>cityToggle(k)}/>{names[k]}</label></div>);

  return <div className="os-layers">
    <Tabs label="Layer view" value={view} select={setView} items={{all:'All',active:'Active'}} counts={{active:total}}/>
    {page==='environment'&&view==='all'&&<div className="os-styles" role="group" aria-label="Map appearance">{Object.entries({reality:['Light','sun'],night:['Midnight','cloud'],satellite:['Satellite','map'],terrain:['Terrain','terrain'],environment:['Air','air']}).map(([id,[label,icon]])=>
      <button key={id} aria-pressed={id===(preset||'reality')} onClick={()=>applyVisualPreset(id)}><Icon name={icon}/>{label}</button>)}</div>}
    <input type="search" placeholder="Filter layers" aria-label="Filter layers" value={filter} onChange={e=>search(e.target.value)}/>
    {page==='environment'&&<>
      {AIR.some(([k,l])=>show(l,air[k]))&&<Group title="Air quality" icon="air" tone="#f97316" count={airCount}>
        {AIR.filter(([k,l])=>show(l,air[k])).map(e=><Overlay key={e[0]} entry={e} checked={air[e[0]]}/>)}
      </Group>}
      {FIRE.some(([k,l])=>show(l,air[k]))&&<Group title="Fire & smoke" icon="flame" tone="#ef4444" count={fireCount}>
        {FIRE.filter(([k,l])=>show(l,air[k])).map(e=><Overlay key={e[0]} entry={e} checked={air[e[0]]}/>)}
      </Group>}
      {(view==='all'||envCount>0)&&<Group title="Environment" icon="environment" tone="#22c55e" count={envCount}>
        {(view==='all'||metric)&&<div className="ur-metric-seg"><Tabs label="Environmental metric" value={metric||'off'} items={{off:'Off',wind:'Wind',co2:'CO₂',o2:'O₂'}} select={id=>state().activateEnvironmentLayer(id==='off'?null:id)}/></div>}
        {Object.entries(TERRAIN).filter(([k,l])=>show(l,terrain[k])).map(([k,label])=>
          <div className="ur-layer" key={k}><label><input className="ur-check" type="checkbox" checked={!!terrain[k]} onChange={()=>{if(!terrain[k])applyVisualPreset('terrain');state().setTerrainSubLayers(prev=>({...prev,[k]:!prev[k]}))}}/>{label}</label></div>)}
      </Group>}
    </>}
    {cityKeys.some(k=>show(CITY[k],layers[k]))&&<Group title="City & facilities" icon="city" tone="#38bdf8" count={cityCount}>{simple(cityKeys,CITY)}</Group>}
    {hazardKeys.some(k=>show(HAZARD[k],layers[k]))&&<Group title="Hazards" icon="shield" tone="#60a5fa" count={hazardCount}>{simple(hazardKeys,HAZARD)}</Group>}
    {view==='active'&&total===0&&<p>No layers are on. Switch to All to choose some.</p>}
    <small className="ur-note ur-layers-foot">Flood scenarios are illustrative. Layer coverage varies by region.</small>
  </div>
}

export function Workspace({page,setPage}) {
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
        <Section title="About"><Pill>Urban Reality OS</Pill></Section>
      </>}
  </Panel>;
}
