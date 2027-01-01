import {Panel,Tool,Tabs,Icon,AirTime} from './Controls';
import {applyVisualPreset} from '../../engines/MapVisualPresets';
import TimeSlider from '../../components/TimeSlider';
import { useEffect, useMemo, useRef, useState } from 'react';
import PerformanceManager from '../../core/PerformanceManager';
import MapEngine from '../../engines/MapEngine';
import useStore from '../../store/useMapStore';
import { summarize } from './metrics';
import { readSavedPlaces } from '../../utils/savedPlaces';

const pages = {time:'Sky & year',city:'City overview',analytics:'Air analytics',environment:'Environment',infrastructure:'Infrastructure',emergency:'Emergency layers',places:'Places',settings:'Settings'};
const presets = [
  ['Region',7,0],['City',11,25],['Neighbourhood',15,48],['Street',18,65],['Bird’s-eye',16,0]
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

function Analytics({close}) {
  const surface=useStore(s=>s.aqiMapSurface);
  const horizon=useStore(s=>s.aqiMapHorizon);
  const enabled=useStore(s=>s.aqiMode);
  const fire=useStore(s=>s.aqiFireDetectionCount);
  const {rows,bins,mean}=useMemo(()=>summarize(surface,horizon),[surface,horizon]);
  const [question,ask]=useState('rank');
  if(!enabled) return <button onClick={()=>state().setAqiMode(true)}>Load Delhi NCR stations</button>;
  if(!surface) return <p role="status">Waiting for the NCR station network. Check the AQI service if this persists.</p>;
  const pairs=rows.flatMap(r=>{
    const current=r.station.current_aqi;
    const base=Date.parse(r.station.timestamp);
    if(!Number.isFinite(current)||!r.date||!Number.isFinite(base)||Math.abs(r.date.getTime()-base-horizon*3600000)>1800000) return [];
    return [{...r,delta:r.value-current}];
  }).sort((a,b)=>b.delta-a.delta);
  const ranked=question==='rise'?pairs.filter(x=>x.delta>0):rows;
  return <>
    <div className="ur-caption">{surface.location} · {horizon==='current'?'Latest available':'Forecast +'+horizon+' h'}</div>
    <AirTime/>
    <strong className="ur-value">{mean==null?'—':mean.toFixed(1)} <small>mean AQI</small></strong>
    <p>{rows.length} of {surface.stations.length} stations · unweighted, including available estimates and historical values. Missing readings excluded.</p>
    {bins.map(b=><div className="ur-bin" key={b.name}><span>{b.name}</span><i><b style={{background:b.color,width:(100*b.count/(rows.length||1))+'%'}}/></i>{b.count}</div>)}
    <p>Indian AQI · station counts. {fire!=null && fire+' FIRMS detections in the loaded feed.'}</p>
    <select aria-label="Station comparison" value={question} onChange={e=>ask(e.target.value)}>
      <option value="rank">Which stations rank highest?</option>
      <option value="rise">Where is AQI projected to rise?</option>
    </select>
    {question==='rise' && <p>{horizon==='current'?'Select a future horizon on the map timeline.':pairs.length+' matching station times. Change from the latest available baseline.'}</p>}
    {!ranked.length && <p>No matching station values.</p>}
    {ranked.slice(0,8).map(({station:s,value,date,source,kind,category,delta})=>
      <button className="ur-result" key={s.station_id} onClick={()=>{
        state().setAqiForecastStationId(s.station_id);state().setAqiIntelligenceOpen(true);
        focus([s.longitude,s.latitude],13);
      }}><b>{s.name} · {value.toFixed(0)} {delta!=null && '(+'+delta.toFixed(1)+')'}</b>
      <small>{category} · {kind} · {source}</small><small>{date?.toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}) || 'Unknown time'} IST</small></button>)}
    <small>Surface assembled {surface.generated_at || 'at unknown time'}</small>
  </>;
}

const overlays=[
  ['Stations','Station points and low-zoom counts','ncr-aqi-surface-circles','circle'],
  ['Heatmap','Interpolated density, not sensor coverage','ncr-aqi-surface-heat','heatmap'],
  ['HexSurface','H3 spatial estimates'],['Hex3d','Extruded H3 estimates'],
  ['NasaFire','NASA FIRMS detections','nasa-firms-points','circle'],
  ['SmokeAerosol','Aerosol proxy','nasa-aerosol-circles','circle'],
  ['WindTransport','Transport paths','nasa-fire-transport-lines','line'],
  ['FireInfluence','Station influence estimate','nasa-fire-influence-circles','circle']
];
function Overlay({entry:[key,label,id,type]}) {
  const checked=useStore(s=>s['aqiMapShow'+key]);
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
  return <div className="ur-layer"><label><input type="checkbox" checked={!!checked} onChange={e=>state()['setAqiMapShow'+key](e.target.checked)}/>{label}</label>
    {checked && id && <div className="ur-row"><input aria-label={label+' opacity'} type="range" min="0" max="1" step=".05" value={opacity??1} onChange={e=>setOpacity(Number(e.target.value))}/>
    <button onClick={()=>{const map=MapEngine.getMap();if(map?.getLayer(id))map.moveLayer(id)}}>To front</button></div>}</div>;
}
function Layers({page}) {
  const layers=useStore(s=>s.layers);
  const enabled=useStore(s=>s.aqiMode);
  const preset=useStore(s=>s.visualPreset);
  const metric=useStore(s=>s.environmentLayer?.activeSubLayer);
  const terrain=useStore(s=>s.terrainSubLayers);
  const [filter,search]=useState('');
  const match=text=>text.toLowerCase().includes(filter.trim().toLowerCase());
  const group=(name,items)=>items.some(x=>match(x[1]))&&<section className="os-layer-group"><h3>{name}</h3>
    {items.filter(x=>match(x[1])).map(entry=><Overlay key={entry[0]} entry={entry}/>)}</section>;
  const names={hospitals:'Hospitals',schools:'Schools',policeStations:'Police',fireStations:'Fire stations',drainage:'Drainage',traffic:'Traffic',nasaEvents:'NASA events',flood:'Flood scenario',floodDepth:'Flood depth',airQuality:'Air quality overlay',windAdvection:'Wind advection',co2Emissions:'CO₂ emissions'};
  const keys=page==='emergency'?['flood','floodDepth','nasaEvents','fireStations','hospitals']:page==='infrastructure'?Object.keys(names).slice(0,6):Object.keys(names);
  return <div className="os-layers">
    {page==='environment'&&<>
      <h3>Map appearance</h3>
      <div className="os-styles">{Object.entries({reality:'Light',night:'Midnight',satellite:'Satellite',terrain:'Terrain',environment:'Air'}).map(([id,label])=>
        <button key={id} aria-pressed={id===(preset||'reality')} onClick={()=>applyVisualPreset(id)}><Icon name={id==='terrain'?'terrain':id==='environment'?'air':'layers'}/>{label}</button>)}</div>
      <input type="search" placeholder="Filter layers" aria-label="Filter layers" value={filter} onChange={e=>search(e.target.value)}/>
      {!enabled?<button className="ur-result" onClick={()=>state().setAqiMode(true)}>Enable station & fire layers →</button>:<>
        {group('Air quality',overlays.slice(0,4))}
        {group('Fire & transport',overlays.slice(4))}
      </>}
      <h3>Environmental metrics</h3>
      <Tabs label="Environmental metric" value={metric||'off'} items={{off:'Off',wind:'Wind',co2:'CO₂',o2:'O₂'}} select={id=>state().activateEnvironmentLayer(id==='off'?null:id)}/>
      {Object.entries({heat:'Urban heat',elevation:'Elevation',green:'Green cover',hillshade:'Hillshade'}).filter(([,label])=>match(label)).map(([k,label])=>
        <label key={k}><input type="checkbox" checked={!!terrain[k]} onChange={()=>{if(!terrain[k])applyVisualPreset('terrain');state().setTerrainSubLayers(prev=>({...prev,[k]:!prev[k]}))}}/>{label}</label>)}
    </>}
    <h3>City overlays</h3>
    {keys.filter(k=>match(names[k])).map(k=><label key={k}><input type="checkbox" checked={!!layers[k]} onChange={()=>k==='airQuality'?state().setLayers(p=>({...p,airQuality:!p.airQuality,aqi:!p.airQuality})):state().toggleLayer(k)}/>{names[k]}</label>)}
    <small>Flood scenarios are illustrative. Layer coverage varies by region.</small>
  </div>
}
export function Workspace({page,setPage}) {
  const safe=useStore(s=>s.safeMode);
  const cesium=useStore(s=>s.cesiumActive);
  const close=()=>setPage(null);
  if(!pages[page])return null;
  const saved=page==='places'?readSavedPlaces():[];
  return <Panel key={page} title={pages[page]} icon={page} close={close}>
      {page==='time'&&<TimeSlider forceSky/>}
      {page==='city' && <>
        <div className="ur-caption">Camera · centred on your map</div>
        {cesium?<p>Switch to standard fidelity in Digital Twin for MapLibre camera presets.</p>:<div className="ur-grid">{presets.map(([name,z,p])=><button key={name} onClick={()=>focus(null,z,p)}>{name}</button>)}</div>}
        <button className="ur-result" onClick={()=>{close();state().setDigitalTwinPanelOpen(true)}}>Digital twin · 2D / 3D and terrain ↗</button>
        <button className="ur-result" onClick={()=>{state().setAqiMode(true);setPage('analytics')}}>Delhi NCR · air analytics →</button>
        <button className="ur-result" onClick={()=>setPage('environment')}>Environmental layers →</button>
      </>}
      {page==='analytics' && <Analytics close={close}/>}
      {['infrastructure','environment','emergency'].includes(page) && <Layers page={page}/>}
      {page==='places' && (saved.length?saved.map(s=><button className="ur-result" key={s.id} onClick={()=>{focus(s.coordinates,15);close()}}>{s.name}</button>):<p>Save a location on the map to revisit it here.</p>)}
      {page==='settings' && <><label><input type="checkbox" checked={safe} onChange={()=>{state().setSafeMode(!safe);PerformanceManager.setSafeMode(!safe)}}/>Safe rendering mode</label><p>Use the system reduced motion preference to suppress camera flights and interface transitions.</p><button onClick={()=>{localStorage.removeItem('recentSearches');state().setNotification('Search history cleared.')}}>Clear recent searches</button></>}
  </Panel>;
}
