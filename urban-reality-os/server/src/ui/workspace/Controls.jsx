import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import useStore from '../../store/useMapStore';
import {horizons,horizonLabel} from './horizons';

/*
 * Urban Reality OS — shared UI primitives.
 * One icon set, one panel shell, one segmented control, one slider. Every
 * screen (Explore, AQI, Environment, Simulation, Analytics, Intelligence)
 * is composed from these so proportions and behaviour stay identical.
 */
const paths={
 menu:'M3 6h18M3 12h18M3 18h12',
 apps:'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
 city:'M3 21V8h6v13m0-17h7v17m0-11h5v11M2 21h20M12 8h1m-1 4h1m-1 4h1',
 layers:'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
 places:'M12 22S4 15 4 10a8 8 0 1116 0c0 5-8 12-8 12zM15 10a3 3 0 11-6 0 3 3 0 016 0',
 search:'M17 10a7 7 0 11-14 0 7 7 0 0114 0M15 15l6 6',
 air:'M2 8h11a3 3 0 10-3-3M2 12h17a2 2 0 10-2-2M2 16h11a3 3 0 11-3 3',
 wind:'M2 8h11a3 3 0 10-3-3M2 12h17a2 2 0 10-2-2M2 16h11a3 3 0 11-3 3',
 station:'M12 22V12m-3 9h6M9 10a3 3 0 116 0 3 3 0 01-6 0M6 4a8 8 0 000 12M18 4a8 8 0 010 12',
 terrain:'M2 19l7-13 4 7 3-5 6 11zM6 12l3 1 2-3',
 analytics:'M3 20h18M6 16V9m6 7V4m6 12v-5',
 simulation:'M12 2l9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10',
 cube:'M12 2l9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10',
 explore:'M22 12a10 10 0 11-20 0 10 10 0 0120 0M15.5 8.5l-2 5-5 2 2-5z',
 environment:'M5 20c-1-9 5-15 15-15 0 10-6 16-15 15zM5 20l8-8',
 intelligence:'M12 3l1.9 4.6 4.6 1.9-4.6 1.9L12 16l-1.9-4.6-4.6-1.9 4.6-1.9zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z',
 fly:'M2 11l20-9-9 20-2-9zM11 13L22 2',
 views:'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM15 12a3 3 0 11-6 0 3 3 0 016 0',
 settings:'M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z',
 sliders:'M3 6h5m4 0h9M3 12h11m4 0h3M3 18h4m4 0h10M8 4h4v4H8zm6 6h4v4h-4zm-7 6h4v4H7z',
 time:'M22 12a10 10 0 11-20 0 10 10 0 0120 0M12 6v6l4 2',
 status:'M2 12h5l3-8 4 16 3-8h5',
 close:'M6 6l12 12M6 18L18 6',min:'M5 12h14',plus:'M12 5v14M5 12h14',
 expand:'M4 10V4h6m4 16h6v-6M4 4l16 16',restore:'M5 12h14M12 5v14',
 play:'M7 4l12 8-12 8z',pause:'M8 5v14m8-14v14',
 reset:'M4 5v6h6M4 11a8 8 0 118 9',next:'M9 6l6 6-6 6',back:'M15 6l-6 6 6 6',
 skipBack:'M19 5L9 12l10 7zM5 5v14',skipNext:'M5 5l10 7-10 7zM19 5v14',
 chevron:'M6 9l6 6 6-6',
 image:'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9.5a1.5 1.5 0 11-3 0 1.5 1.5 0 013 0',
 move:'M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3',
 street:'M12 7a2.5 2.5 0 100-5 2.5 2.5 0 000 5zM9 22l1-9h4l1 9M8 13h8',
 ruler:'M3 17L17 3l4 4L7 21zM7 13l2 2M10 10l2 2M13 7l2 2',
 polygon:'M12 3l8 6-3 11H7L4 9z',
 rect:'M4 6h16v12H4z',
 circle:'M21 12a9 9 0 11-18 0 9 9 0 0118 0',
 pen:'M3 21l3-1 12-12-2-2L4 18zM14 6l4 4M3 21c3-6 8-3 11-9',
 pin:'M12 22s7-6.5 7-12a7 7 0 10-14 0c0 5.5 7 12 7 12zM14.5 10a2.5 2.5 0 11-5 0 2.5 2.5 0 015 0',
 trash:'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
 download:'M12 3v12M7 10l5 5 5-5M4 21h16',
 camera:'M4 7h4l2-3h4l2 3h4v13H4zM15.5 13a3.5 3.5 0 11-7 0 3.5 3.5 0 017 0',

 bell:'M6 8a6 6 0 1112 0c0 7 3 8 3 8H3s3-1 3-8M10 21a2 2 0 004 0',
 user:'M20 21a8 8 0 10-16 0M16 7a4 4 0 11-8 0 4 4 0 018 0',
 north:'M12 3l6 17-6-4-6 4z',
 locate:'M12 2v3M12 19v3M2 12h3M19 12h3M19 12a7 7 0 11-14 0 7 7 0 0114 0M15 12a3 3 0 11-6 0 3 3 0 016 0',
 external:'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5',
 flame:'M12 22c4 0 7-3 7-7 0-5-5-8-5-13-3 2-5 5-5 8-1-1-2-2-2-4-2 2-2 5-2 9 0 4 3 7 7 7z',
 droplet:'M12 2.7s7 7.3 7 12.3a7 7 0 11-14 0c0-5 7-12.3 7-12.3z',
 building:'M4 21V5l8-3v19M12 9l8 3v9M2 21h20M8 7v1M8 11v1M8 15v1M16 14v1M16 18v1',
 bolt:'M13 2L4 14h7l-1 8 9-12h-7z',
 info:'M22 12a10 10 0 11-20 0 10 10 0 0120 0M12 16v-5M12 8h.01',
 check:'M5 12l5 5 9-11',
 undo:'M9 14L4 9l5-5M4 9h10a6 6 0 010 12h-3',redo:'M15 14l5-5-5-5M20 9H10a6 6 0 000 12h3',
 cursor:'M4 3l7 17 2-7 7-2z',
 map:'M9 4L3 6v14l6-2 6 2 6-2V4l-6 2zM9 4v14M15 6v14',
 road:'M4 21L9 3M20 21L15 3M12 5v2M12 11v2M12 17v2',
 civic:'M3 21h18M5 21V10M19 21V10M9 21v-6h6v6M2 10l10-6 10 6z',
 hospital:'M4 21V5a1 1 0 011-1h14a1 1 0 011 1v16M2 21h20M12 8v6M9 11h6',
 park:'M12 22v-6M6 16h12L12 3z',
 industrial:'M2 21V10l6 4V10l6 4V4h4l1 17zM2 21h20',
 home:'M3 11l9-8 9 8M5 9v12h14V9M10 21v-6h4v6',
 store:'M4 10v11h16V10M3 10l2-6h14l2 6zM3 10a3 3 0 006 0 3 3 0 006 0 3 3 0 006 0M10 21v-5h4v5',
 transit:'M6 17V6a3 3 0 013-3h6a3 3 0 013 3v11zM6 12h12M9 20l-1 2M15 20l1 2M9 15h.01M15 15h.01',
 shield:'M12 2l8 3v6c0 5-3.5 9-8 11-4.5-2-8-6-8-11V5z',
 zone:'M3 3h18v18H3zM3 9h18M9 21V9',
 heat:'M14 14.8V4a2 2 0 10-4 0v10.8a4 4 0 104 0z',
 calendar:'M4 5h16v16H4zM4 10h16M8 3v4M16 3v4',
 trend:'M3 17l6-6 4 4 8-8M15 7h6v6',
 alert:'M12 3l10 18H2zM12 10v4M12 17h.01',
 sun:'M12 17a5 5 0 100-10 5 5 0 000 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4',
 rain:'M7 15a4 4 0 0 1-.6-7.96A5.5 5.5 0 0 1 17 8.5a3.5 3.5 0 0 1 .5 6.97M8 18l-1 2.5M12 17.5 11 20M16 18l-1 2.5',
 drop:'M12 3.5s6 6.4 6 10.5a6 6 0 0 1-12 0c0-4.1 6-10.5 6-10.5Z',
 save:'M6 3.5h9.5L19.5 7.5V20a.5.5 0 0 1-.5.5H5a.5.5 0 0 1-.5-.5V4a.5.5 0 0 1 .5-.5ZM8 3.5v5h7v-5M8 20.5v-6h8v6',
 cloud:'M17.5 19H8a6 6 0 111.7-11.8A7 7 0 0121 12.5 3.5 3.5 0 0117.5 19z',
 fullscreen:'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
};
export function Icon({name,size=18}){return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]||paths.layers}/></svg>}

export function Tool({icon,label,quiet,badge,...props}){
 return <button type="button" className="os-tool" title={label} aria-label={label} {...props}><Icon name={icon}/>{!quiet&&<span>{label}</span>}{badge?<i className="ur-badge-dot" aria-hidden="true"/>:null}</button>;
}

/** Segmented control — the one tab style used everywhere. */
export function Tabs({items,value,select,label,counts}){
 return <div role="group" aria-label={label} className="os-tabs">{Object.entries(items).map(([id,title])=><button key={id} aria-pressed={value===id} onClick={()=>select(id)}>{title}{counts?.[id]!=null&&<em>{counts[id]}</em>}</button>)}</div>
}

/**
 * Contextual side panel. `side` decides which edge it docks to:
 * tools and layers dock left, inspection and analytics dock right.
 */
export function Panel({title,subtitle,children,icon,close,wide=false,side='left',actions=null}){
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
 return createPortal(<aside tabIndex={-1} aria-label={title} data-side={side} className={'os-panel os-surface '+size+' '+side} ref={ref}>
  <header>
   <span className="os-panel__icon"><Icon name={icon}/></span>
   <div className="os-panel__title"><h2>{title}</h2>{subtitle&&!mini&&<small>{subtitle}</small>}</div>
   {actions}
   <Tool icon={mini?'restore':'min'} label={mini?'Restore':'Minimize'} quiet onClick={()=>resize(mini?'normal':'mini')}/>
   {!mini&&<Tool icon="expand" label={size==='wide'?'Collapse':'Expand'} quiet onClick={()=>resize(size==='wide'?'normal':'wide')}/>}
   <Tool icon="close" label="Close panel" quiet onClick={close}/>
  </header>
  <div className="os-body" hidden={mini}>{children}</div>
 </aside>,document.body)
}


export function Track({label,value,max,onChange,text}){
 return <input className="os-track" type="range" min="0" max={max} value={value} aria-label={label} aria-valuetext={text} onChange={e=>onChange(Number(e.target.value))} style={{'--filled':100*value/max+'%'}}/>
}
export function AirTime(){
 const hour=useStore(s=>s.aqiMapHorizon);
 const i=Math.max(0,horizons.indexOf(hour));
 const set=useStore(s=>s.setAqiMapHorizon);
 return <div className="os-airtime"><Track label="AQI forecast horizon" max={6} value={i} text={horizonLabel(hour)} onChange={v=>set(horizons[v])}/>
 <div>{horizons.map(h=><button key={h} aria-pressed={hour===h} onClick={()=>set(h)}>{horizonLabel(h)}</button>)}</div></div>
}
export function AirTabs(){
 const page=useStore(s=>s.workspace);
 const select=useStore(s=>s.setWorkspace);
 return <Tabs label="Air intelligence" items={{overview:'Network',station:'Station',forecast:'Forecast',insight:'Insights'}} value={page} select={select}/>
}

/** Small labelled value tile (pollutants, KPIs, asset stats). */
export function Stat({label,value,unit,tone,hint,onClick,active}){
 const Tag=onClick?'button':'div';
 return <Tag className="ur-stat" data-active={active||undefined} onClick={onClick} style={tone?{'--tone':tone}:undefined}>
  <span className="ur-stat__label">{label}</span>
  <strong className="ur-stat__value">{value}{unit&&<small>{unit}</small>}</strong>
  {hint&&<span className="ur-stat__hint">{hint}</span>}
 </Tag>
}

/** Pill for status/category, coloured by the category colour passed in. */
export function Pill({children,tone}){
 return <span className="ur-pill" style={tone?{'--tone':tone}:undefined}>{children}</span>
}

/** Section heading inside panels. */
export function Section({title,aside,children}){
 return <section className="ur-section"><header><h3>{title}</h3>{aside}</header>{children}</section>
}

/** Live/updated indicator — only shown when a real timestamp exists. */
export function Freshness({label,tone='var(--ur-good)'}){
 if(!label)return null;
 return <span className="ur-fresh"><i style={{background:tone}}/>{label}</span>
}
