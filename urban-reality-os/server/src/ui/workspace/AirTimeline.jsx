import {useEffect,useRef,useState} from 'react';
import useStore from '../../store/useMapStore';
import {Icon} from './Controls';
import {horizons,horizonLabel} from './horizons';
import {parseApiTimestamp} from '../../adapters/aqiForecastAdapter';

/*
 * Bottom forecast timeline (map dock). Drives the same
 * aqiMapHorizon state the map layers and panels already read, so scrubbing
 * here updates stations, heatmap and hex surfaces together.
 */
const STEP_MS=1600;
const fmt=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',day:'2-digit',month:'short',year:'numeric'});
const fmtTime=new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit',hour12:false});

export default function AirTimeline(){
 const hour=useStore(s=>s.aqiMapHorizon)||'current';
 const set=useStore(s=>s.setAqiMapHorizon);
 const surface=useStore(s=>s.aqiMapSurface);
 const appMode=useStore(s=>s.appMode);
 const aqiMode=useStore(s=>s.aqiMode);
 const [playing,setPlaying]=useState(false);
 const timer=useRef(0);
 const index=Math.max(0,horizons.indexOf(hour));
 const [now,setNow]=useState(()=>Date.now());
 useEffect(()=>{const t=setInterval(()=>setNow(Date.now()),60000);return ()=>clearInterval(t)},[]);

 useEffect(()=>{
   if(!playing)return;
   timer.current=setTimeout(()=>{
     const next=index+1;
     if(next>=horizons.length){setPlaying(false);return}
     set(horizons[next]);
   },STEP_MS);
   return ()=>clearTimeout(timer.current);
 },[playing,index,set]);

 if(appMode==='simulation')return null;

 // Anchor the clock to the surface's own timestamp when it has one; otherwise to now.
 const origin=parseApiTimestamp(surface?.generated_at)||null;
 const base=origin?origin.getTime():now;
 const valid=new Date(base+(hour==='current'?0:hour*3600000));
 const pct=index/(horizons.length-1)*100;
 const stop=()=>setPlaying(false);

 return <section className="ur-timeline os-surface" aria-label="Forecast timeline">
  <div className="ur-timeline__row">
   <button type="button" className="ur-timeline__play" aria-label={playing?'Pause forecast playback':'Play forecast'} aria-pressed={playing}
     onClick={()=>{if(!playing&&index===horizons.length-1)set(horizons[0]);setPlaying(!playing)}}>
    <Icon name={playing?'pause':'play'} size={16}/>
   </button>
   <select aria-label="Forecast horizon" value={String(hour)} onChange={e=>{stop();set(e.target.value==='current'?'current':Number(e.target.value))}}>
    {horizons.map(h=><option key={h} value={String(h)}>{horizonLabel(h)}</option>)}
   </select>
   <span className="ur-chip" title={origin?'Forecast issue time from the AQI service':'Local clock'}>{fmt.format(valid)}</span>
   <span className="ur-chip">{fmtTime.format(valid)}</span>
   <span className="ur-timeline__hint">{aqiMode?(origin?'IST · AQI forecast':'IST · waiting for forecast'):'Turn on an air layer to see forecasts'}</span>
  </div>
  <div className="ur-timeline__track">
   <input type="range" min="0" max={horizons.length-1} step="1" value={index} aria-label="Forecast horizon" aria-valuetext={horizonLabel(hour)}
     onChange={e=>{stop();set(horizons[Number(e.target.value)])}} style={{'--filled':pct+'%'}}/>
   <div className="ur-timeline__ticks">
    {horizons.map(h=><button type="button" key={h} aria-pressed={h===hour} onClick={()=>{stop();set(h)}}>{horizonLabel(h)}</button>)}
   </div>
  </div>
 </section>;
}
