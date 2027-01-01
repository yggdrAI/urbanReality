import {useEffect,useState} from 'react';
import MapTools,{formatLength,formatArea} from '../../engines/MapToolsEngine';
import useStore from '../../store/useMapStore';
import {Icon} from './Controls';

/* Draw & measure toolbar. Opens from the map-control rail; Escape or the
   close button ends the current tool. Heavy drawing code loads on first use. */
const TOOLS=[
 ['linestring','Distance','ruler'],
 ['polygon','Area','polygon'],
 ['rectangle','Rectangle','rect'],
 ['circle','Circle','circle'],
 ['freehand','Freehand','pen'],
 ['point','Pin','pin'],
 ['select','Select & edit','cursor'],
];

function useTools(){
 const [state,setState]=useState(()=>MapTools.getState());
 useEffect(()=>MapTools.subscribe(setState),[]);
 return state;
}

export default function MapToolsBar({onClose}){
 const {mode,features}=useTools();
 const [busy,setBusy]=useState(false);
 const note=m=>useStore.getState().setNotification?.(m);
 useEffect(()=>{
   const onKey=e=>{if(e.key==='Escape'&&!e.defaultPrevented){MapTools.setMode(null)}};
   window.addEventListener('keydown',onKey);
   return ()=>window.removeEventListener('keydown',onKey);
 },[]);
 useEffect(()=>()=>{MapTools.setMode(null)},[]);

 const totals=features.reduce((t,f)=>{
   if(f.measure?.kind==='line')t.length+=f.measure.length;
   if(f.measure?.kind==='area')t.area+=f.measure.area;
   return t;
 },{length:0,area:0});
 const count=features.filter(f=>f.measure).length;

 return <div className="ur-tools" role="toolbar" aria-label="Measure and draw">
  <div className="ur-tools__row">
   {TOOLS.map(([id,label,icon])=><button key={id} type="button" className="ur-tools__btn" aria-pressed={mode===id} aria-label={label} data-tip={label}
     onClick={async()=>{setBusy(true);await MapTools.setMode(mode===id?null:id);setBusy(false)}}><Icon name={icon} size={16}/></button>)}
   <i className="ur-tools__sep" aria-hidden="true"/>
   <button type="button" className="ur-tools__btn" aria-label="Delete selected shape" data-tip="Delete selected" disabled={!count} onClick={()=>MapTools.removeSelected()}><Icon name="trash" size={16}/></button>
   <button type="button" className="ur-tools__btn" aria-label="Clear all shapes" data-tip="Clear all" disabled={!count} onClick={()=>MapTools.clear()}><Icon name="reset" size={16}/></button>
   <button type="button" className="ur-tools__btn" aria-label="Download shapes as GeoJSON" data-tip="Download GeoJSON" disabled={!count} onClick={()=>{if(!MapTools.downloadGeoJSON())note('Draw something first.')}}><Icon name="download" size={16}/></button>
   <button type="button" className="ur-tools__btn" aria-label="Save map image" data-tip="Save map image (PNG)" onClick={async()=>{const ok=await MapTools.exportImage();if(!ok)note('The map image could not be saved. One of the map sources may not allow it.')}}><Icon name="camera" size={16}/></button>
   <i className="ur-tools__sep" aria-hidden="true"/>
   <button type="button" className="ur-tools__btn" aria-label="Close tools" data-tip="Close" onClick={onClose}><Icon name="close" size={15}/></button>
  </div>
  <div className="ur-tools__readout" aria-live="polite">
   {busy?'Loading tools…':mode&&mode!=='select'
     ?{linestring:'Click to add points, double-click to finish.',polygon:'Click to add corners, click the first point to close.',rectangle:'Click two opposite corners.',circle:'Click the centre, then the edge.',freehand:'Click, draw, click again to finish.',point:'Click to drop a pin.'}[mode]
     :count?<>{totals.length>0&&<span>Distance <b>{formatLength(totals.length)}</b></span>}{totals.area>0&&<span>Area <b>{formatArea(totals.area)}</b></span>}<span>{count} shape{count===1?'':'s'}</span></>
     :'Pick a tool to measure distance or area, sketch a site, or drop pins.'}
  </div>
 </div>;
}
