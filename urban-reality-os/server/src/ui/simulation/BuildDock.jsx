import {useState} from 'react';
import {Icon, Panel, Tabs} from '../workspace/Controls';
import useMapStore from '../../store/useMapStore';

import { getBuildingByType } from '../../core/building/BuildingRegistry.js';
import { DOCK_GROUPS } from './modeTypes.js';

/** Asset type → icon from the shared set. */
function assetIcon(id=''){
  if(/zone/.test(id))return 'zone';
  if(/road/.test(id))return 'road';
  if(/residential/.test(id))return 'home';
  if(/commercial|mixed/.test(id))return 'store';
  if(/industrial/.test(id))return 'industrial';
  if(/hospital/.test(id))return 'hospital';
  if(/school/.test(id))return 'civic';
  if(/police/.test(id))return 'shield';
  if(/fire/.test(id))return 'flame';
  if(/water|drain/.test(id))return 'droplet';
  if(/power|solar/.test(id))return 'bolt';
  if(/green|park/.test(id))return 'park';
  if(/metro|bus/.test(id))return 'transit';
  return 'building';
}

/** Build mode asset library (Build reference): category tabs, search, tile grid. */
export default function BuildDock({
  selectedType,
  onSelect,
  onCancel,
  visible,
}) {
  const [group,choose]=useState(DOCK_GROUPS[0].id);
  const [query,setQuery]=useState('');
  const [closed,hide]=useState(false);
  const workspace=useMapStore(s=>s.workspace);
  if (!visible || workspace) return null;
  if(closed)return <button className="os-asset-open os-surface" onClick={()=>hide(false)}><Icon name="cube"/>Assets</button>;
  const q=query.trim().toLowerCase();
  const ids=q?DOCK_GROUPS.flatMap(g=>g.items):DOCK_GROUPS.find(g=>g.id===group).items;
  const defs=ids.map(id=>getBuildingByType(id)).filter(Boolean).filter(d=>!q||d.name.toLowerCase().includes(q));
  return <Panel title="Assets" subtitle="Pick an asset, then click the map to place it" icon="cube" close={()=>{if(selectedType)onCancel();hide(true)}}>
    <div className="ur-assets-search"><input type="search" placeholder="Search assets…" aria-label="Search assets" value={query} onChange={e=>setQuery(e.target.value)}/></div>
    {!q&&<Tabs label="Asset category" value={group} select={choose} items={Object.fromEntries(DOCK_GROUPS.map(g=>[g.id,g.label]))}/>}
    <div className="ur-asset-grid">
      {defs.map(def=>
        <button aria-pressed={selectedType===def.id} key={def.id} onClick={()=>onSelect(def.id)} style={{'--tone':def.color||'var(--ur-accent)'}} title={def.name}>
          <span><Icon name={assetIcon(def.id)} size={19}/></span>
          <b>{def.name}</b><small>{def.cost>0?'$'+Number(def.cost).toLocaleString():'Free'}</small>
        </button>)}
    </div>
    {!defs.length&&<p>No assets match “{query}”.</p>}
    {selectedType&&<div className="ur-actions"><button className="ur-btn" onClick={onCancel}>Cancel placement</button></div>}
  </Panel>;
}
