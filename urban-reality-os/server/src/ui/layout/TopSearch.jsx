import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { parseCoordinates } from '../workspace/metrics';
import { readSavedPlaces } from '../../utils/savedPlaces';
import { fetchAqiStations } from '../../adapters/aqiForecastAdapter';
import useMapStore from '../../store/useMapStore';

const valid = x => x && typeof x.title==='string' && Number.isFinite(x.lat) && Number.isFinite(x.lng) && Math.abs(x.lat)<=90 && Math.abs(x.lng)<=180;
function recent() {
  try {return JSON.parse(localStorage.getItem('recentSearches')||'[]').filter(valid).slice(0,8)}
  catch {return []}
}

export default memo(function TopSearch({onLocationSelect}) {
  const [open,show]=useState(false);
  const [query,setQuery]=useState('');
  const [index,highlight]=useState(0);
  const [remote,setRemote]=useState([]);
  const [notice,status]=useState('');
  const [history,setHistory]=useState([]);
  const stations=useMapStore(s=>s.aqiForecastStations);
  const root=useRef(null);
  const q=query.trim();
  const items=useMemo(()=>{
    const point=parseCoordinates(q);
    if(point)return [{...point,title:q,subtitle:'Coordinates'}];
    const matches=x=>valid(x)&&[x.title,x.station].join(' ').toLowerCase().includes(q.toLowerCase());
    const places=readSavedPlaces().map(p=>({title:p.name,lng:p.coordinates[0],lat:p.coordinates[1],subtitle:'Saved place'}));
    const local=q?(stations||[]).map(s=>({title:s.name,station:s.id,subtitle:'AQI station · '+s.id,lat:Number(s.latitude),lng:Number(s.longitude)})):[];
    const all=[...local,...places,...history.map(x=>({...x,subtitle:'Recent'}))].filter(matches).slice(0,7);
    return [...all,...remote].slice(0,12);
  },[q,stations,history,remote]);

  // Ctrl/⌘ K focuses search (simulation mode keeps Ctrl K for its AI command bar).
  useEffect(()=>{
    const onKey=e=>{
      if(!(e.ctrlKey||e.metaKey)||e.key.toLowerCase()!=='k')return;
      if(useMapStore.getState().appMode==='simulation')return;
      e.preventDefault();
      root.current?.querySelector('input')?.focus();
    };
    window.addEventListener('keydown',onKey);
    return ()=>window.removeEventListener('keydown',onKey);
  },[]);
  useEffect(()=>{
    if(!open || stations?.length)return;
    const abort=new AbortController();
    fetchAqiStations({signal:abort.signal}).then(list=>useMapStore.getState().setAqiForecastStations(list)).catch(()=>{if(!abort.signal.aborted)status('Station search unavailable')});
    return ()=>abort.abort();
  },[open,stations?.length]);
  useEffect(()=>{
    if(!open || q.length<2 || parseCoordinates(q) || /^[A-Z]{2,5}_/i.test(q))return;
    const controller=new AbortController();
    let timeout;
    const timer=setTimeout(async()=>{
      status('Searching places…');
      timeout=setTimeout(()=>controller.abort('timeout'),8000);
      try{
        const response=await fetch('https://photon.komoot.io/api/?limit=5&q='+encodeURIComponent(q),{signal:controller.signal});
        if(!response.ok)throw Error();
        const data=await response.json();
        if(controller.signal.aborted)return;
        const rows=data.features.map(f=>{
          const p=f.properties;
          const [lng,lat]=f.geometry.coordinates;
          return {lng,lat,title:[p.name,p.housenumber,p.street,p.city,p.state,p.country].filter(Boolean).filter((s,i,a)=>a.indexOf(s)===i).join(', '),subtitle:'Photon · OpenStreetMap'};
        }).filter(x=>valid(x)&&x.title);
        setRemote(rows);status(rows.length?'':'No address matches');
      }catch{
        if(!controller.signal.aborted || controller.signal.reason==='timeout')status('Address search unavailable. Try coordinates or saved places.');
      }finally{clearTimeout(timeout)}
    },420);
    return ()=>{clearTimeout(timer);clearTimeout(timeout);controller.abort()};
  },[q,open]);

  function change(value){setQuery(value);setRemote([]);highlight(0);status('');show(true)}
  function select(item){
    if(!item)return;
    setQuery(item.title);show(false);
    const next=[item,...recent().filter(x=>x.title!==item.title)].slice(0,8);
    try{localStorage.setItem('recentSearches',JSON.stringify(next))}catch{/* Private storage */}
    useMapStore.getState().setWorkspace(null);
    if(item.station){
      const s=useMapStore.getState();
      s.setAqiMode(true);s.setAqiForecastStationId(item.station);s.setAqiIntelligenceOpen(true);
    }
    onLocationSelect(item.lng,item.lat,item.title);
  }
  function keys(e){
    if(e.key==='Escape'){e.preventDefault();show(false);return}
    if(e.key==='Enter'){e.preventDefault();if(open)select(items[index]);return}
    if(!['ArrowUp','ArrowDown'].includes(e.key)||!items.length)return;
    e.preventDefault();show(true);
    const next=(index+(e.key==='ArrowUp'?-1:1)+items.length)%items.length;
    highlight(next);document.getElementById('ur-item-'+next)?.scrollIntoView({block:'nearest'});
  }
  return <div className="ur-search" ref={root} onBlur={e=>{if(!root.current.contains(e.relatedTarget))show(false)}}>
    <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="m12 12 6 6"/></svg>
    <input type="text" role="combobox" aria-label="Search places, coordinates and stations" aria-controls="ur-options" aria-autocomplete="list" aria-expanded={open} aria-activedescendant={open&&items[index]?'ur-item-'+index:undefined}
      placeholder="Search places, stations, coordinates…" value={query} onFocus={()=>{setHistory(recent());show(true)}} onClick={()=>show(true)} onChange={e=>change(e.target.value)} onKeyDown={keys}/>
    {query&&<button aria-label="Clear search" onMouseDown={e=>e.preventDefault()} onClick={()=>{change('');root.current.querySelector('input').focus()}}>×</button>}
    {!query&&<kbd aria-hidden="true">{/Mac|iPhone|iPad/.test(navigator.platform||'')?'⌘ K':'Ctrl K'}</kbd>}
    {open&&<div className="ur-results ur-glass"><div id="ur-options" role="listbox" aria-label="Search results">
      {items.map((item,i)=><button tabIndex={-1} key={i} id={'ur-item-'+i} role="option" aria-selected={index===i} className="ur-result" onMouseDown={e=>e.preventDefault()} onClick={()=>select(item)}>{item.title}<small>{item.subtitle}</small></button>)}
    </div><small role="status">{notice || (!items.length?'Enter a place, station or latitude, longitude':'')}</small></div>}
  </div>;
});
