import {useEffect,useMemo,useState} from 'react';
import {fetchStationHistory,categoryColorFromAqi} from '../../adapters/aqiForecastAdapter';
import {AreaChart} from '../../ui/workspace/Charts';

const HOUR=3600000;
const tz={timeZone:'Asia/Kolkata'};
const fmtLong=x=>new Date(x.timestamp).toLocaleString('en-IN',{...tz,month:'short',day:'numeric',hour:'numeric',minute:'numeric',year:'numeric'});
const fmtHour=ms=>new Date(ms).toLocaleTimeString('en-IN',{...tz,hour:'2-digit',minute:'2-digit',hour12:false});

/** Station archive as an area chart. Gaps in the archive stay visible as breaks. */
export default function StationHistory({station,expanded=false}) {
  const [data,set]=useState(null);
  useEffect(()=>{
    const controller=new AbortController();
    fetchStationHistory(station,{signal:controller.signal,timeoutMs:20000})
      .then(result=>{if(!controller.signal.aborted)set(result)})
      .catch(()=>{if(!controller.signal.aborted)set({samples:[]})});
    return ()=>controller.abort();
  },[station]);

  const chart=useMemo(()=>{
    const samples=(data?.samples||[]).filter(p=>Number.isFinite(p.aqi)&&Number.isFinite(Date.parse(p.timestamp)));
    if(!samples.length)return null;
    const pts=[];
    samples.forEach((p,i)=>{
      const t=Date.parse(p.timestamp);
      if(i&&t-Date.parse(samples[i-1].timestamp)>1.5*HOUR)pts.push({x:t-HOUR,y:null});
      pts.push({x:t,y:p.aqi,label:fmtHour(t)+' IST'});
    });
    const x0=pts[0].x,x1=pts[pts.length-1].x;
    const xLabels=x1>x0?[0,.25,.5,.75,1].map(f=>{const x=x0+(x1-x0)*f;return {x,label:fmtHour(x)}}):[];
    return {samples,pts,xLabels};
  },[data]);

  if(!data)return <small role="status">Loading station archive…</small>;
  if(!chart)return <small>Station archive unavailable</small>;
  const {samples,pts,xLabels}=chart;
  const first=samples[0], last=samples[samples.length-1];
  const change=last.aqi-first.aqi;
  const color=categoryColorFromAqi(last.aqi)||'var(--ur-accent)';
  return <div className="ur-history">
    <AreaChart points={pts} xLabels={xLabels} color={color} ariaLabel={`Hourly AQI, ${samples.length} samples. Gaps indicate unavailable hours.`}/>
    <small>{samples.length} hourly samples · change {change>=0?'+':''}{change.toFixed(1)} · {data.source}</small>
    <details open={expanded}><summary>Readings</summary>
      <p>{fmtLong(first)} – {fmtLong(last)} IST</p>
      <table><tbody>{[...samples].reverse().map(p=><tr key={p.timestamp}><td>{fmtLong(p)}</td><td>{p.aqi.toFixed(1)}</td></tr>)}</tbody></table>
    </details>
  </div>;
}
