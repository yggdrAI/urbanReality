import {useState} from 'react';
import {Icon, Panel} from '../workspace/Controls';

import { getBuildingByType } from '../../core/building/BuildingRegistry.js';
import { DOCK_GROUPS } from './modeTypes.js';

export default function BuildDock({
  selectedType,
  onSelect,
  onCancel,
  visible,
}) {
  const [group,choose]=useState(DOCK_GROUPS[0].id);
  const [closed,hide]=useState(false);
  if (!visible) return null;
  if(closed)return <button className="os-asset-open os-surface" onClick={()=>hide(false)}>Build assets</button>;
  return <Panel title="Build assets" icon="simulation" close={()=>{if(selectedType)onCancel();hide(true)}}>
    <div className="os-assets">
      <select aria-label="Asset category" value={group} onChange={e=>choose(e.target.value)}>
        {DOCK_GROUPS.map(g=><option value={g.id} key={g.id}>{g.label}</option>)}
      </select>
      {DOCK_GROUPS.find(g=>g.id===group).items.map(id=>getBuildingByType(id)).filter(Boolean).map(def=>
        <button aria-pressed={selectedType===def.id} key={def.id} onClick={()=>onSelect(def.id)}>
          <span style={{color:def.color||'var(--sky)'}}><Icon name={/road|park|green/i.test(def.id)?'terrain':'city'}/></span>
          <b>{def.name}</b><small>{def.cost>0?'$'+Number(def.cost).toLocaleString():'Place'}</small>
        </button>)}
      {selectedType&&<button onClick={onCancel}>Cancel placement</button>}
    </div>
  </Panel>;
}
