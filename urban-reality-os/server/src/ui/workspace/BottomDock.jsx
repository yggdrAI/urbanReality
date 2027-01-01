import {useEffect,useMemo,useState} from 'react';
import {OPEN_DATA,subscribeOpenData} from '../../engines/OpenDataLayers';
import {indiaAqi} from '../../utils/indiaAqi';
import useStore from '../../store/useMapStore';
import MapEngine from '../../engines/MapEngine';
import {Icon} from './Controls';
import AirTimeline from './AirTimeline';
import {summarize} from './metrics';
import {AQI_CATEGORY_COLORS,categoryColorFromAqi} from '../../adapters/aqiForecastAdapter';
import {MAJOR_INDIAN_CITIES} from '../../constants/mapConstants';

/*
 * Bottom dock, as in the Environment reference: current conditions at the map
 * centre (left), the forecast timeline (centre) and a legend for the layers on
 * the map (right). Every figure comes from a live source; anything missing is
 * left out rather than filled in.
 */

/* ── Where is the map looking? ────────────────────────────────────────── */
function useMapCenter(){
 const ready=useStore(s=>s.mapReady);
 const [center,setCenter]=useState(null);
 useEffect(()=>{
   const map=ready&&MapEngine.getMap();
   if(!map)return;
   const sync=()=>{const c=map.getCenter();setCenter({lat:c.lat,lng:c.lng})};
   sync();
   map.on('moveend',sync);
   return ()=>map.off('moveend',sync);
 },[ready]);
 return center;
}

const km=(a,b)=>{
 const r=Math.PI/180,dLat=(b.lat-a.lat)*r,dLng=(b.lng-a.lng)*r;
 const h=Math.sin(dLat/2)**2+Math.cos(a.lat*r)*Math.cos(b.lat*r)*Math.sin(dLng/2)**2;
 return 12742*Math.asin(Math.sqrt(h));
};
function placeName(c){
 if(!c)return null;
 if(c.lat>28.2&&c.lat<29.05&&c.lng>76.7&&c.lng<77.75)return 'Delhi NCR';
 let best=null,dist=Infinity;
 for(const city of MAJOR_INDIAN_CITIES){const d=km(c,city);if(d<dist){dist=d;best=city}}
 return best&&dist<45?best.name:null;
}

/* ── Pointer position (and terrain height when 3D terrain is on) ───────── */
function usePointer(){
 const ready=useStore(s=>s.mapReady);
 const [p,setP]=useState(null);
 useEffect(()=>{
   const map=ready&&MapEngine.getMap();
   if(!map)return;
   // Readout refreshes at most ~12 times a second and only when the rounded value changes,
   // so moving the pointer never re-renders React on every frame.
   let timer=0,last=null,prev='';
   const flush=()=>{
     timer=0;
     if(!last){if(prev){prev='';setP(null)}return}
     let elev=null;
     try{if(map.getTerrain?.())elev=map.queryTerrainElevation?.(last)}catch{/* no terrain */}
     const next={lat:last.lat,lng:last.lng,elev:Number.isFinite(elev)?elev:null};
     const key=`${next.lat.toFixed(4)},${next.lng.toFixed(4)},${next.elev==null?'':Math.round(next.elev)}`;
     if(key===prev)return;
     prev=key;setP(next);
   };
   const move=e=>{last=e.lngLat;if(!timer)timer=setTimeout(flush,80)};
   const out=()=>{last=null;if(!timer)timer=setTimeout(flush,80)};
   map.on('mousemove',move);map.on('mouseout',out);
   return ()=>{clearTimeout(timer);map.off('mousemove',move);map.off('mouseout',out)};
 },[ready]);
 return p;
}

/* ── Current weather from Open-Meteo (free, no key; the app already uses it) ── */
const weatherCache=new Map();
function useWeather(center){
 const [weather,setWeather]=useState(null);
 const key=center?`${center.lat.toFixed(1)},${center.lng.toFixed(1)}`:null;
 useEffect(()=>{
   if(!key)return;
   const hit=weatherCache.get(key);
   const fresh=hit&&Date.now()-hit.at<15*60000;
   const abort=new AbortController();
   const [lat,lng]=key.split(',');
   const t=setTimeout(()=>{
     if(fresh){setWeather(hit.data);return}
     fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m,precipitation,weather_code&timezone=auto`,{signal:abort.signal})
       .then(r=>r.ok?r.json():Promise.reject(new Error('weather '+r.status)))
       .then(j=>{const data=j?.current||null;weatherCache.set(key,{at:Date.now(),data});setWeather(data)})
       .catch(()=>{if(!abort.signal.aborted)setWeather(null)});
   },400);
   return ()=>{clearTimeout(t);abort.abort()};
 },[key]);
 return weather;
}
const COMPASS=['N','NE','E','SE','S','SW','W','NW'];
const dir=deg=>Number.isFinite(deg)?COMPASS[Math.round(deg/45)%8]:'';
const cloudy=code=>Number.isFinite(code)&&code>=2;

/* ── Nearest station AQI, with what kind of value it is ──────────────── */
function useNearestAqi(center){
 const surface=useStore(s=>s.aqiMapSurface);
 const horizon=useStore(s=>s.aqiMapHorizon)||'current';
 return useMemo(()=>{
   if(!center||!surface?.stations?.length)return null;
   const {rows}=summarize(surface,horizon);
   let best=null,dist=Infinity;
   for(const r of rows){
     const lat=Number(r.station.latitude),lng=Number(r.station.longitude);
     if(!Number.isFinite(lat)||!Number.isFinite(lng))continue;
     const d=km(center,{lat,lng});
     if(d<dist){dist=d;best=r}
   }
   return best&&dist<25?best:null;
 },[center,surface,horizon]);
}

/* ── Modelled air quality where no station is near (Open-Meteo / Copernicus CAMS) ── */
const aqCache=new Map();
function useModelAqi(center,skip){
 const [val,setVal]=useState(null);
 const key=center&&!skip?`${center.lat.toFixed(1)},${center.lng.toFixed(1)}`:null;
 useEffect(()=>{
   if(!key)return;
   const hit=aqCache.get(key);
   const abort=new AbortController();
   const [lat,lng]=key.split(',');
   const t=setTimeout(()=>{
     if(hit&&Date.now()-hit.at<30*60000){setVal(hit.data);return}
     fetch(`https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lng}&current=pm2_5,pm10,nitrogen_dioxide,ozone&timezone=auto`,{signal:abort.signal})
       .then(r=>r.ok?r.json():Promise.reject(new Error('aq '+r.status)))
       .then(j=>{const c=j?.current||{};const v=indiaAqi({pm25:c.pm2_5,pm10:c.pm10});const data=v==null?null:{value:v,pm25:c.pm2_5,pm10:c.pm10,no2:c.nitrogen_dioxide,o3:c.ozone,time:c.time};aqCache.set(key,{at:Date.now(),data});setVal(data)})
       .catch(()=>{if(!abort.signal.aborted)setVal(null)});
   },600);
   return ()=>{clearTimeout(t);abort.abort()};
 },[key]);
 return key?val:null;
}

function Conditions(){
 const center=useMapCenter();
 const weather=useWeather(center);
 const aqi=useNearestAqi(center);
 const model=useModelAqi(center,!!aqi);
 const pointer=usePointer();
 const name=placeName(center);
 if(!center)return null;
 const w=weather||{};
 const has=v=>Number.isFinite(v);
 const tone=aqi?categoryColorFromAqi(aqi.value):null;
 const kindNote=aqi&&aqi.kind!=='Observation'?{Estimate:'est.','Stale / historical':'old',Forecast:'fcst','Past forecast':'fcst',Unverified:'unverified'}[aqi.kind]:null;
 return <div className="ur-conditions" role="group" aria-label="Conditions at the map centre">
  <span className="ur-conditions__place"><Icon name="places" size={15}/>{name||`${center.lat.toFixed(2)}°, ${center.lng.toFixed(2)}°`}</span>
  {has(w.temperature_2m)&&<span title="Air temperature (Open-Meteo)"><Icon name={cloudy(w.weather_code)?'cloud':'sun'} size={16}/>{Math.round(w.temperature_2m)}°C</span>}
  {has(w.wind_speed_10m)&&<span title="Wind at 10 m (Open-Meteo)"><Icon name="wind" size={16}/>{Math.round(w.wind_speed_10m)} km/h {dir(w.wind_direction_10m)}</span>}
  {has(w.relative_humidity_2m)&&<span title="Relative humidity (Open-Meteo)"><Icon name="drop" size={15}/>{Math.round(w.relative_humidity_2m)}%</span>}
  {has(w.precipitation)&&<span title="Precipitation this hour (Open-Meteo)"><Icon name="rain" size={16}/>{w.precipitation.toFixed(1)} mm</span>}
  {aqi&&<span className="ur-conditions__aqi" title={`${aqi.station.name} · ${aqi.kind} · ${aqi.source}`}><i style={{background:tone}}/>AQI <b>{Math.round(aqi.value)}</b>{kindNote&&<small>{kindNote}</small>}</span>}
  {!aqi&&model&&<span className="ur-conditions__aqi" title={`Modelled, not a station reading: Copernicus CAMS via Open-Meteo. PM2.5 ${Math.round(model.pm25)} µg/m³, PM10 ${Math.round(model.pm10)} µg/m³. India AQI estimated from these.`}><i style={{background:categoryColorFromAqi(model.value)}}/>AQI <b>{model.value}</b><small>model</small></span>}
  {pointer&&<span className="ur-conditions__coords" aria-live="off">{Math.abs(pointer.lat).toFixed(4)}°{pointer.lat>=0?'N':'S'} {Math.abs(pointer.lng).toFixed(4)}°{pointer.lng>=0?'E':'W'}{pointer.elev!=null&&` · ${Math.round(pointer.elev)} m`}</span>}
 </div>;
}

/* ── Legend ───────────────────────────────────────────────────────────── */
const RAMPS={
 rain:{title:'Rainfall intensity',ramp:'linear-gradient(90deg,#1e3a5f,#1d4ed8,#22d3ee,#a5f3fc)',labels:['0','2.5','7.6','50+ mm/h']},
 flood:{title:'Flood depth',ramp:'linear-gradient(90deg,#bfdbfe,#60a5fa,#2563eb,#1e3a8a)',labels:['0 m','1 m','2 m','3 m+']},
 wind:{title:'Wind transport',ramp:'linear-gradient(90deg,#60a5fa,#38bdf8,#22c55e,#eab308,#f97316)',labels:['Calm','','','Strong']},
};
/* Which legends matter right now: one per environmental layer family that is on. */
function useOpenDataOn(){
 const [on,setOn]=useState([]);
 useEffect(()=>subscribeOpenData(st=>setOn(st.on)),[]);
 return on;
}
function useLegendTabs(){
 const open=useOpenDataOn();
 const fire=useStore(s=>!!(s.aqiMapShowNasaFire||s.aqiMapShowSmokeAerosol||s.aqiMapShowWindTransport||s.aqiMapShowFireInfluence));
 const air=useStore(s=>!!(s.aqiMode||s.aqiMapShowStations||s.aqiMapShowHeatmap||s.aqiMapShowHexSurface||s.aqiMapShowHex3d||s.layers?.airQuality));
 const flood=useStore(s=>!!(s.layers?.flood||s.layers?.floodDepth));
 const wind=useStore(s=>!!(s.environmentLayer?.activeSubLayer==='wind'||s.layers?.windAdvection));
 const tabs=[];
 if(air)tabs.push('aqi');
 if(fire)tabs.push('fire');
 if(flood)tabs.push('flood');
 if(wind)tabs.push('wind');
 for(const k of open)tabs.push('od:'+k);
 tabs.push('rain');
 return tabs;
}
const TAB_LABEL={aqi:'AQI',fire:'Fire',rain:'Rain',flood:'Flood',wind:'Wind',
 'od:water':'Water','od:landcover':'Land','od:impervious':'Built','od:heat':'Heat','od:nightlights':'Lights'};

function LegendBody({tab}){
 if(tab.startsWith('od:')){
   const d=OPEN_DATA[tab.slice(3)];
   if(!d)return null;
   const l=d.legend||{};
   return <>{l.classes
     ?<ul>{l.classes.map(([c,n])=><li key={n}><i style={{background:c,borderRadius:2}}/><span>{n}</span></li>)}</ul>
     :<div className="ur-legend__ramp"><b>{l.title}</b><i style={{background:l.ramp}}/><div>{l.labels.map((x,i)=><span key={i}>{x}</span>)}</div></div>}
    <p className="ur-legend__note">{d.source}{d.date?`, ${d.date()}`:''} · {d.licence}</p></>;
 }
 if(tab==='aqi')return <><ul>{AQI_CATEGORY_COLORS.map((b,i)=><li key={b.name}><i style={{background:b.color}}/><span>{b.name}</span><small>{(i?AQI_CATEGORY_COLORS[i-1].max+1:0)}–{b.max}</small></li>)}</ul>
   <p className="ur-legend__note">India AQI (CPCB) bands</p></>;
 if(tab==='fire')return <><ul>
    <li><i style={{background:'#dc2626'}}/><span>Fire · high confidence</span></li>
    <li><i style={{background:'#f97316'}}/><span>Medium confidence</span></li>
    <li><i style={{background:'#fdba74'}}/><span>Low confidence</span></li>
   </ul>
   <div className="ur-legend__ramp"><b>Smoke (aerosol)</b><i style={{background:'linear-gradient(90deg,rgba(125,211,252,.55),rgba(251,191,36,.6),rgba(248,113,113,.7))'}}/><div><span>Low</span><span>High</span></div></div>
   <p className="ur-legend__note">NASA FIRMS, last 24 h</p></>;
 const r=RAMPS[tab];
 return <div className="ur-legend__ramp"><b>{r.title}</b><i style={{background:r.ramp}}/><div>{r.labels.map((l,i)=><span key={i}>{l}</span>)}</div>
   {tab==='flood'&&<p className="ur-legend__note">Modelled scenario, not observed</p>}
 </div>;
}

/** Contextual legend: a compact popover above the bar, led by the layers that are on. */
function Legend({open,setOpen}){
 const tabs=useLegendTabs();
 const lead=tabs[0];
 const [pick,setPick]=useState(null);
 const tab=pick&&tabs.includes(pick)?pick:lead;
 if(!open)return null;
 return <section className="ur-legend" id="ur-legend" aria-label="Map legend">
  <header>
   {tabs.length>1
     ?<div className="ur-seg" role="tablist" aria-label="Legend">{tabs.map(t=><button key={t} role="tab" aria-selected={t===tab} onClick={()=>setPick(t)}>{TAB_LABEL[t]}</button>)}</div>
     :<b>{TAB_LABEL[tab]}</b>}
   <button type="button" className="ur-icon-btn" aria-label="Close legend" onClick={()=>setOpen(false)}><Icon name="close" size={14}/></button>
  </header>
  <LegendBody tab={tab}/>
 </section>;
}

export default function BottomDock(){
 const appMode=useStore(s=>s.appMode);
 const cesium=useStore(s=>s.cesiumActive);
 const [legend,setLegendState]=useState(()=>{try{return localStorage.getItem('ur.legend')==='open'}catch{return false}});
 const setLegend=v=>{setLegendState(v);try{localStorage.setItem('ur.legend',v?'open':'closed')}catch{/* private mode */}};
 if(appMode==='simulation')return null;
 return <>
  <div className="ur-bar" role="region" aria-label="Conditions and forecast timeline">
   <Conditions/>
   <AirTimeline/>
   {!cesium&&<button type="button" className="ur-bar__legend" aria-expanded={legend} aria-controls="ur-legend" onClick={()=>setLegend(!legend)}>
     <Icon name="layers" size={15}/><span>Legend</span><Icon name="chevron" size={13}/></button>}
  </div>
  {!cesium&&<Legend open={legend} setOpen={setLegend}/>}
 </>;
}
