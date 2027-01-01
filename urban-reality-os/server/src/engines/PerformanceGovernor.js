/**
 * PerformanceGovernor — keeps camera motion near 60 fps.
 *
 * MapLibre only renders while something changes, so the real measure of
 * smoothness is the frame rate *during* camera movement. The governor counts
 * frames between movestart and moveend and, when recent moves fall short,
 * lowers the canvas pixel ratio one step at a time (the single biggest GPU
 * cost on high-DPI screens). It gives resolution back when there's headroom.
 */
import { createLogger } from '../core/Logger';

const log = createLogger('PerformanceGovernor');

const TARGET = 55;     // fps we consider smooth
const HEADROOM = 59;   // fps that lets us raise resolution again
const STEP = 0.25;
const MIN_MOVE_MS = 600;
const WINDOW = 3;

export function initialPixelRatio({ software = false, quality = 'medium' } = {}) {
  const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
  const cores = (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 4;
  let cap = 2;
  if (software || quality === 'low') cap = 1;
  else if (cores <= 4) cap = 1.5;
  return Math.max(1, Math.min(dpr, cap));
}

export default class PerformanceGovernor {
  constructor(map, { maxRatio } = {}) {
    this.map = map;
    this.maxRatio = maxRatio || map.getPixelRatio?.() || 1;
    this.fps = 0;
    this._frames = 0;
    this._start = 0;
    this._samples = [];
    this._onRender = () => { if (this._start) this._frames += 1; };
    this._onStart = () => { this._start = performance.now(); this._frames = 0; };
    this._onEnd = () => this._sample();
    map.on('render', this._onRender);
    map.on('movestart', this._onStart);
    map.on('moveend', this._onEnd);
  }

  _sample() {
    if (!this._start) return;
    const ms = performance.now() - this._start;
    const frames = this._frames;
    this._start = 0;
    // Flights with tile preloading decode extra tiles on purpose; don't judge the GPU by them.
    if (ms < MIN_MOVE_MS || document.hidden || this.map._urPreloading) return;
    const fps = (frames * 1000) / ms;
    this.fps = Math.round(fps);
    this._samples.push(fps);
    if (this._samples.length > WINDOW) this._samples.shift();
    if (this._samples.length < WINDOW) return;
    const avg = this._samples.reduce((a, b) => a + b, 0) / this._samples.length;
    const ratio = this.map.getPixelRatio?.();
    if (!ratio || !this.map.setPixelRatio) return;
    if (avg < TARGET && ratio > 1) {
      const next = Math.max(1, +(ratio - STEP).toFixed(2));
      this.map.setPixelRatio(next);
      this._samples = [];
      log.info(`Camera moves averaged ${Math.round(avg)} fps; render resolution ${ratio} → ${next}`);
    } else if (avg >= HEADROOM && ratio < this.maxRatio) {
      const next = Math.min(this.maxRatio, +(ratio + STEP).toFixed(2));
      this.map.setPixelRatio(next);
      this._samples = [];
    }
  }

  destroy() {
    this.map.off('render', this._onRender);
    this.map.off('movestart', this._onStart);
    this.map.off('moveend', this._onEnd);
  }
}
