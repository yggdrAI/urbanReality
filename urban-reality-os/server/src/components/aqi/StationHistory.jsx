import {useEffect,useState} from 'react';
import {fetchStationHistory,categoryColorFromAqi} from '../../adapters/aqiForecastAdapter';

export default function StationHistory({station,expanded=false}) {
  const [data,set]=useState(null);
  useEffect(()=>{
    const controller=new AbortController();
    fetchStationHistory(station,{signal:controller.signal,timeoutMs:20000})
      .then(result=>{if(!controller.signal.aborted)set(result)})
      .catch(()=>{if(!controller.signal.aborted)set({samples:[]})});
    return ()=>controller.abort();
  },[station]);
  if(!data)return <small role="status">Loading station archive…</small>;
  const points=data.samples;
  if(!points.length)return <small>Station archive unavailable</small>;
  const first=points[0], last=points[points.length-1];
  const change=last.aqi-first.aqi;
  const time=x=>new Date(x.timestamp).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',month:'short',day:'numeric',hour:'numeric',minute:'numeric',year:'numeric'});
  return <details className="ur-history" open={expanded}>
    <summary>Historical AQI · {points.length} samples · Δ {change.toFixed(1)}</summary>
    <p>{data.source} · {time(first)} – {time(last)} IST</p>
    <svg viewBox="0 0 288 80" role="img" aria-label="Hourly AQI from 0 to 500. Gaps indicate unavailable hours.">
      {points.map(p=><rect key={p.timestamp} x={276-(Date.parse(last.timestamp)-Date.parse(p.timestamp))/3600000*12} y={80-p.aqi*.16} width="10" height={p.aqi*.16} fill={categoryColorFromAqi(p.aqi)}><title>{time(p)} IST · AQI {p.aqi.toFixed(1)}</title></rect>)}
    </svg>
    <small>Hourly AQI · 0–500 · change from first to last available hour</small>
    <table><tbody>{points.map(p=><tr key={p.timestamp}><td>{time(p)}</td><td>{p.aqi.toFixed(1)}</td></tr>)}</tbody></table>
  </details>;
}
