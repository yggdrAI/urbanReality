import {useEffect,useState} from 'react';
import {HAS_MAPTILER_KEY,TOMTOM_KEY} from '../../constants/mapConstants';

const env=(k)=>((import.meta.env&&import.meta.env[k])||'').trim();
const BACKEND=env('VITE_BACKEND_URL').replace(/\/$/,'');
const AQI_API=(env('VITE_AQI_FORECAST_URL')||'/aqi-api').replace(/\/$/,'');

/* Each source says what it feeds, its licence, and how to check it is answering.
   `probe` returns true when the source answers; `needs` says what is missing if it can't. */
const SOURCES=[
 {name:'OpenFreeMap (OSM vector tiles)',feeds:'Base map, roads, buildings',licence:'ODbL (OSM) · free',refresh:'Weekly',probe:'https://tiles.openfreemap.org/planet'},
 {name:'AWS Terrain Tiles (Terrarium)',feeds:'3D terrain, elevation readout',licence:'Open (Mapzen/AWS)',refresh:'Static',probe:'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/0/0/0.png'},
 {name:'OpenStreetMap Overpass',feeds:'Hospitals, police, fire, schools',licence:'ODbL',refresh:'Live (minutes)',probe:'https://overpass-api.de/api/status'},
 {name:'Open-Meteo Forecast',feeds:'Weather chip, wind, rain timeline',licence:'CC BY 4.0 · non-commercial free',refresh:'Hourly',probe:'https://api.open-meteo.com/v1/forecast?latitude=28.6&longitude=77.2&current=temperature_2m'},
 {name:'Open-Meteo Air Quality (Copernicus CAMS)',feeds:'Modelled AQI where no station is near',licence:'CC BY 4.0 · non-commercial free',refresh:'Hourly (model)',probe:'https://air-quality-api.open-meteo.com/v1/air-quality?latitude=28.6&longitude=77.2&current=pm2_5'},
 {name:'NASA FIRMS / GIBS',feeds:'Fires, smoke, heat, built-up, night lights',licence:'Open (NASA EOSDIS)',refresh:'Daily',probe:'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/0/0/0.png'},
 {name:'JRC Global Surface Water',feeds:'Water and flood extent',licence:'CC BY 4.0',refresh:'Static (to 2021)',probe:'https://storage.googleapis.com/global-surface-water/tiles2021/occurrence/4/11/6.png'},
 {name:'ESA WorldCover (Terrascope)',feeds:'10 m land cover',licence:'CC BY 4.0',refresh:'Static (2021)',probe:'https://services.terrascope.be/wms/v2?SERVICE=WMS&REQUEST=GetMap&VERSION=1.1.1&LAYERS=WORLDCOVER_2021_MAP&STYLES=&SRS=EPSG:3857&BBOX=8590000,3330000,8600000,3340000&WIDTH=8&HEIGHT=8&FORMAT=image/png'},
 {name:'NASA EONET',feeds:'Natural events',licence:'Open (NASA)',refresh:'Daily',probe:'https://eonet.gsfc.nasa.gov/api/v3/events?limit=1'},
 {name:'Photon geocoder (Komoot)',feeds:'Search',licence:'ODbL · fair use',refresh:'Weekly',probe:'https://photon.komoot.io/api/?q=delhi&limit=1'},
 {name:'CPCB / SIH AQI forecast API',feeds:'Station AQI and forecasts',licence:'Your service',refresh:'Hourly',probe:`${AQI_API}/health`,needs:'backend',hint:'Runs at VITE_AQI_FORECAST_URL'},
 {name:'Urban Reality backend',feeds:'OpenAQ, WAQI, WorldPop, NASA POWER proxies',licence:'Your service',refresh:'On request',probe:BACKEND?`${BACKEND}/api/health`:null,needs:'backend',hint:'Set VITE_BACKEND_URL and run the server'},
 {name:'MapTiler',feeds:'Topo, satellite and dark styles, compare',licence:'Free tier with key',refresh:'Weekly',key:HAS_MAPTILER_KEY,needs:'key',hint:'VITE_MAPTILER_API_KEY'},
 {name:'TomTom Traffic',feeds:'Live traffic flow',licence:'Free tier with key',refresh:'Live',key:!!TOMTOM_KEY,needs:'key',hint:'VITE_TOMTOM_API_KEY'},
 {name:'Sample files in /data',feeds:'Flood polygon, demographics, traffic (scenario only)',licence:'Hand-made samples',refresh:'Never',sample:true},
];

async function check(s,signal){
 if(s.sample)return 'sample';
 if('key' in s)return s.key?'ok':'needs key';
 if(!s.probe)return s.needs==='backend'?'needs backend':'no data';
 try{
   const r=await fetch(s.probe,{signal,method:'GET'});
   return r.ok?'ok':(s.needs==='backend'?'needs backend':'no data');
 }catch{ return s.needs==='backend'?'needs backend':'unreachable'; }
}

const TONE={ok:'#22c55e','needs key':'#fbbf24','needs backend':'#fbbf24',sample:'#a78bfa','no data':'#f87171',unreachable:'#f87171',checking:'#94a3b8'};

export default function DataSources(){
 const [st,setSt]=useState({});
 useEffect(()=>{
   const abort=new AbortController();
   const t=setTimeout(()=>abort.abort(),8000);
   SOURCES.forEach(s=>check(s,abort.signal).then(v=>setSt(p=>({...p,[s.name]:v}))));
   return ()=>{clearTimeout(t);abort.abort()};
 },[]);
 return <ul className="ur-sources">
  {SOURCES.map(s=>{const v=st[s.name]||'checking';return <li key={s.name}>
    <i style={{background:TONE[v]}}/>
    <div><b>{s.name}</b><small>{s.feeds} · {s.licence} · {s.refresh}</small>
      {(v==='needs key'||v==='needs backend')&&s.hint&&<small className="ur-sources__hint">{s.hint}</small>}</div>
    <em>{v}</em>
  </li>})}
 </ul>;
}
