import {Tool,Track,Icon} from '../workspace/Controls';
import {useState} from 'react';
import {
  CommandBus,
  startSimulationCommand,
  pauseSimulationCommand,
} from '../../simulation/index.js';
import WorldState from '../../simulation/WorldState.js';
import SimulationClock from '../../simulation/SimulationClock.js';
import { useWorldRevision } from './useWorldRevision.js';

const SPEEDS = [
  { id: 'paused', label: 'Pause', speed: 0 },
  { id: '1', label: '1×', speed: 1 },
  { id: '2', label: '3×', speed: 3 },
  { id: '10', label: '8×', speed: 8 },
];

export default function SimulationTimeline({ cityEngine, compact = false }) {
  useWorldRevision();
  const snap = WorldState.getSnapshot();
  const clock = snap.simulation?.clock || SimulationClock.get();
  const running = Boolean(snap.simulation?.running) && !clock.paused;
  const year = clock.year || 2026;
  const day = clock.day || 1;
  const hour = Math.floor(clock.hour ?? 8);
  const date = new Date(Date.UTC(year,0,day)).toISOString().slice(0,10);

  const seek = (iso, time) => {
    if(!iso) return;
    const y = Number(iso.slice(0,4));
    if(y<1900 || y>2200)return;
    const d = 1 + Math.floor((Date.parse(iso)-Date.UTC(y,0,1))/86400000);
    return CommandBus.dispatch({type:'SetSimulationTime',payload:{year:y,day:d,hour:time,minute:0}},{cityEngine});
  };

  const setSpeed = async (entry) => {
    if (!cityEngine) return;
    if (entry.id === 'paused' || entry.speed === 0) {
      await CommandBus.dispatch(pauseSimulationCommand(), { cityEngine });
      return;
    }
    await CommandBus.dispatch(
      startSimulationCommand({ speed: entry.speed >= 8 ? 'ultra' : entry.speed >= 2 ? 'fast' : 'normal' }),
      { cityEngine },
    );
  };

  const step = async (dir) => {
    const nextHour = Math.max(0, Math.min(23, hour + dir));
    await CommandBus.dispatch(
      { type: 'SetSimulationTime', payload: { hour: nextHour, day, year } },
      { cityEngine },
    );
  };

  const [rate,setRate]=useState(1);
  return <section className="os-clock os-surface" aria-label="Simulation timeline">
    <div className="os-clock__title"><Icon name="calendar"/>Simulation timeline</div>
    <div className="os-date">
      <input type="date" aria-label="Simulation date" min="1900-01-01" max="2200-12-31" value={date} onChange={e=>seek(e.target.value,hour)}/>
      <input type="time" step="3600" aria-label="Simulation time" value={String(hour).padStart(2,'0')+':00'} onChange={e=>e.target.value&&seek(date,Number(e.target.value.slice(0,2)))}/>
    </div>
    <div className="os-clock__transport">
      <Tool icon="skipBack" label="Step back one hour" quiet disabled={hour===0} onClick={()=>step(-1)}/>
      <button type="button" className="os-tool ur-play" aria-label={running?'Pause':'Play'} aria-pressed={running} onClick={()=>setSpeed(running?SPEEDS[0]:SPEEDS[rate])}><Icon name={running?'pause':'play'}/></button>
      <Tool icon="skipNext" label="Step forward one hour" quiet disabled={hour===23} onClick={()=>step(1)}/>
    </div>
    <select aria-label="Simulation speed" value={rate} onChange={e=>{const i=Number(e.target.value);setRate(i);if(running)setSpeed(SPEEDS[i])}}>
      {SPEEDS.slice(1).map((s,i)=><option key={s.id} value={i+1}>{s.label}</option>)}
    </select>
    <Tool icon="reset" label="Reset" onClick={async()=>{await setSpeed(SPEEDS[0]);setRate(1);await seek(year+'-01-01',8)}}/>
    {!compact&&<div className="os-clock__scrub">
      <Track label="Simulation hour" value={hour} max={23} text={hour+':00'} onChange={v=>seek(date,v)}/>
      <div className="os-clock__ticks" aria-hidden="true">{[0,3,6,9,12,15,18,21,23].map(h=><span key={h} style={{left:(h/23*100)+'%'}}>{String(h).padStart(2,'0')}:00</span>)}</div>
    </div>}
  </section>;
}
