import {useId,useMemo,useState} from 'react';

/*
 * Lightweight SVG charts in the Urban Reality design language.
 * They only draw what they are given: no placeholder series, no smoothing
 * that invents values between gaps.
 */

const niceMax=v=>{
  if(!Number.isFinite(v)||v<=0)return 1;
  const p=10**Math.floor(Math.log10(v));
  const n=v/p;
  return (n<=1?1:n<=2?2:n<=2.5?2.5:n<=5?5:10)*p;
};

/**
 * Area chart. points: [{x:number(ms or index), y:number|null, label?:string}]
 * Breaks the line where y is null.
 */
export function AreaChart({points,height=132,color='var(--ur-accent)',yMax,ticks=4,xLabels,format=v=>Math.round(v),unit='',ariaLabel='Chart'}){
  const id=useId().replace(/:/g,'');
  const [hover,setHover]=useState(null);
  const W=320,H=height,L=30,R=8,T=10,B=20;
  const valid=points.filter(p=>Number.isFinite(p.y));
  const model=useMemo(()=>{
    if(!valid.length)return null;
    const xs=points.map(p=>p.x);
    const x0=Math.min(...xs),x1=Math.max(...xs);
    const top=yMax??niceMax(Math.max(...valid.map(p=>p.y))*1.1);
    const xAt=x=>L+(x1===x0?0.5:(x-x0)/(x1-x0))*(W-L-R);
    const yAt=y=>T+(1-Math.min(y,top)/top)*(H-T-B);
    const segs=[];let cur=[];
    points.forEach(p=>{if(Number.isFinite(p.y))cur.push(p);else if(cur.length){segs.push(cur);cur=[]}});
    if(cur.length)segs.push(cur);
    const line=segs.map(s=>s.map((p,i)=>(i?'L':'M')+xAt(p.x).toFixed(1)+' '+yAt(p.y).toFixed(1)).join('')).join('');
    const area=segs.map(s=>'M'+xAt(s[0].x).toFixed(1)+' '+(H-B)+s.map(p=>'L'+xAt(p.x).toFixed(1)+' '+yAt(p.y).toFixed(1)).join('')+'L'+xAt(s[s.length-1].x).toFixed(1)+' '+(H-B)+'Z').join('');
    return {top,xAt,yAt,line,area};
  },[points,yMax]); // eslint-disable-line react-hooks/exhaustive-deps
  if(!model)return <div className="ur-chart ur-chart--empty">No values to chart</div>;
  const last=valid[valid.length-1];
  const grid=Array.from({length:ticks+1},(_,i)=>model.top*i/ticks);
  const onMove=e=>{
    const r=e.currentTarget.getBoundingClientRect();
    const px=(e.clientX-r.left)/r.width*W;
    let best=null,dist=Infinity;
    valid.forEach(p=>{const d=Math.abs(model.xAt(p.x)-px);if(d<dist){dist=d;best=p}});
    setHover(best);
  };
  return <figure className="ur-chart" aria-label={ariaLabel}>
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={ariaLabel} onMouseMove={onMove} onMouseLeave={()=>setHover(null)}>
      <defs><linearGradient id={'g'+id} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={color} stopOpacity=".38"/><stop offset="1" stopColor={color} stopOpacity="0"/></linearGradient></defs>
      {grid.map(v=><g key={v}><line x1={L} x2={W-R} y1={model.yAt(v)} y2={model.yAt(v)} className="ur-chart__grid"/><text x={L-6} y={model.yAt(v)+3} textAnchor="end" className="ur-chart__axis">{Math.round(v)}</text></g>)}
      <path d={model.area} fill={`url(#g${id})`}/>
      <path d={model.line} fill="none" stroke={color} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round"/>
      <circle cx={model.xAt(last.x)} cy={model.yAt(last.y)} r="3.2" fill={color} stroke="var(--ur-bg)" strokeWidth="1.5"/>
      {hover&&<g className="ur-chart__hover"><line x1={model.xAt(hover.x)} x2={model.xAt(hover.x)} y1={T} y2={H-B}/><circle cx={model.xAt(hover.x)} cy={model.yAt(hover.y)} r="3.5" fill={color}/></g>}
      {(xLabels||[]).map(({x,label})=><text key={label+x} x={model.xAt(x)} y={H-5} textAnchor="middle" className="ur-chart__axis">{label}</text>)}
    </svg>
    {hover&&<figcaption className="ur-chart__tip">{hover.label?hover.label+' · ':''}<b>{format(hover.y)}</b>{unit}</figcaption>}
  </figure>;
}

/** Donut: segments [{name,count,color}] */
export function Donut({segments,center,caption,size=132}){
  const total=segments.reduce((s,x)=>s+x.count,0);
  const r=52,c=2*Math.PI*r;
  let acc=0;
  return <div className="ur-donut" style={{width:size,height:size}}>
    <svg viewBox="0 0 132 132" role="img" aria-label={caption}>
      <circle cx="66" cy="66" r={r} fill="none" stroke="var(--ur-surface-3)" strokeWidth="14"/>
      {total>0&&segments.filter(s=>s.count>0).map(s=>{
        const len=c*s.count/total;
        const el=<circle key={s.name} cx="66" cy="66" r={r} fill="none" stroke={s.color} strokeWidth="14" strokeDasharray={`${Math.max(0,len-2)} ${c}`} strokeDashoffset={-acc} transform="rotate(-90 66 66)"/>;
        acc+=len;return el;
      })}
    </svg>
    <div className="ur-donut__center"><strong>{center}</strong><small>{caption}</small></div>
  </div>;
}

/** Tiny trend line for tiles. */
export function Sparkline({values,color='var(--ur-accent)',width=96,height=28}){
  const v=values.filter(Number.isFinite);
  if(v.length<2)return null;
  const lo=Math.min(...v),hi=Math.max(...v),span=hi-lo||1;
  const d=v.map((y,i)=>(i?'L':'M')+(i/(v.length-1)*width).toFixed(1)+' '+(height-2-(y-lo)/span*(height-4)).toFixed(1)).join('');
  return <svg className="ur-spark" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true"><path d={d} fill="none" stroke={color} strokeWidth="1.6" strokeLinecap="round"/></svg>;
}

/** India AQI scale bar with a marker at the current value. */
export function AqiScale({value}){
  const pct=Number.isFinite(value)?Math.max(0,Math.min(100,value/500*100)):null;
  return <div className="ur-aqiscale" aria-hidden="true">
    <i/>{pct!=null&&<b style={{left:pct+'%'}}/>}
  </div>;
}
