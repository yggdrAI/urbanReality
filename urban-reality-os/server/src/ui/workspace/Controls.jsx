import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import useStore from '../../store/useMapStore';

const paths={
 menu:'M3 6h18M3 12h18M3 18h12',city:'M3 21V8h6v13m0-17h7v17m0-11h5v11M2 21h20M12 8h1m-1 4h1m-1 4h1',
 layers:'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
 places:'M12 22S4 15 4 10a8 8 0 1116 0c0 5-8 12-8 12zM15 10a3 3 0 11-6 0 3 3 0 016 0',
 search:'M17 10a7 7 0 11-14 0 7 7 0 0114 0M15 15l6 6',
 air:'M2 8h11a3 3 0 10-3-3M2 12h17a2 2 0 10-2-2M2 16h11a3 3 0 11-3 3',
 station:'M12 22V12m-3 9h6M9 10a3 3 0 116 0 3 3 0 01-6 0M6 4a8 8 0 000 12M18 4a8 8 0 010 12',
 terrain:'M2 19l7-13 4 7 3-5 6 11zM6 12l3 1 2-3',analytics:'M3 20h18M6 16V9m6 7V4m6 12v-5',
 simulation:'M12 2l9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10M8 5l9 5',
 fly:'M2 11l20-9-9 20-2-9zM11 13L22 2',views:'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM15 12a3 3 0 11-6 0 3 3 0 016 0',
 settings:'M3 6h5m4 0h9M3 12h11m4 0h3M3 18h4m4 0h10M8 4h4v4H8zm6 6h4v4h-4zm-7 6h4v4H7z',
 time:'M22 12a10 10 0 11-20 0 10 10 0 0120 0M12 6v6l4 2',
 status:'M2 12h5l3-8 4 16 3-8h5',close:'M6 6l12 12M6 18L18 6',min:'M5 12h14',expand:'M4 10V4h6m4 16h6v-6M4 4l16 16',restore:'M5 12h14M12 5v14',
 play:'M7 4l12 8-12 8z',pause:'M8 5v14m8-14v14',reset:'M4 5v6h6M4 11a8 8 0 118 9',next:'M9 6l6 6-6 6',back:'M15 6l-6 6 6 6'
};
export function Icon({name}){return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]||paths.layers}/></svg>}
export function Tool({icon,label,quiet,...props}){
 return <button type="button" className="os-tool" title={label} aria-label={label} {...props}><Icon name={icon}/>{!quiet&&<span>{label}</span>}</button>;
}
export function Tabs({items,value,select,label}){
 return <div role="group" aria-label={label} className="os-tabs">{Object.entries(items).map(([id,title])=><button key={id} aria-pressed={value===id} onClick={()=>select(id)}>{title}</button>)}</div>
}
export function Panel({title,children,icon,close,wide=false}){
 const [size,resize]=useState(wide?'wide':'normal');
 const ref=useRef();
 const mini=size==='mini';
 useEffect(()=>{
   const prev=document.activeElement;
   ref.current?.focus({preventScroll:true});
   return ()=>{if(prev?.isConnected)prev.focus({preventScroll:true})};
 },[]);
 useEffect(()=>{
   const key=e=>{if(e.key==='Escape'&&!e.defaultPrevented)close()};
   document.addEventListener('keydown',key);
   return ()=>document.removeEventListener('keydown',key);
 },[close]);
 return createPortal(<aside tabIndex={-1} aria-label={title} className={'os-panel os-surface '+size} ref={ref}>
  <header><Icon name={icon}/><h2>{title}</h2>
  <Tool icon={mini?'restore':'min'} label={mini?'Restore':'Minimize'} quiet onClick={()=>resize(mini?'normal':'mini')}/>
  {!mini&&<Tool icon="expand" label={size==='wide'?'Collapse':'Expand'} quiet onClick={()=>resize(size==='wide'?'normal':'wide')}/>}
  <Tool icon="close" label="Close panel" quiet onClick={close}/></header>
  <div className="os-body" hidden={mini}>{children}</div>
 </aside>,document.body)
}
export const horizons=['current',3,6,12,24,48,72];
export function Track({label,value,max,onChange,text}){
 return <input className="os-track" type="range" min="0" max={max} value={value} aria-label={label} aria-valuetext={text} onChange={e=>onChange(Number(e.target.value))} style={{'--filled':100*value/max+'%'}}/>
}
export function AirTime(){
 const hour=useStore(s=>s.aqiMapHorizon);
 const i=Math.max(0,horizons.indexOf(hour));
 const set=useStore(s=>s.setAqiMapHorizon);
 const label=h=>h==='current'?'Now':'+'+h+'h';
 return <div className="os-airtime"><Track label="AQI forecast horizon" max={6} value={i} text={label(hour)} onChange={v=>set(horizons[v])}/>
 <div>{horizons.map(h=><button key={h} aria-pressed={hour===h} onClick={()=>set(h)}>{label(h)}</button>)}</div></div>
}
export function AirTabs(){
 const page=useStore(s=>s.workspace);
 const select=useStore(s=>s.setWorkspace);
 return <Tabs label="Air intelligence" items={{overview:'Network',station:'Station',forecast:'Forecast',insight:'Insights'}} value={page} select={select}/>
}
