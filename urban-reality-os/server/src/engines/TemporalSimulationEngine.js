import EventBus from '../core/EventBus';
import { createLogger } from '../core/Logger';
import { SIMULATION_TIMELINE_MARKS, SIMULATION_TIMELINE_MAX } from '../constants/geospatialConstants';
import { createMockTemporalFrames } from '../data/mockAnalyticsData';
import DeckGLEngine from './analytics/DeckGLEngine';

const log = createLogger('TemporalSimulationEngine');

class TemporalSimulationEngine {
  constructor() {
    this._frames = createMockTemporalFrames();
    this._state = {
      currentMinute: 0,
      playing: false,
      playbackSpeed: 1,
      marks: SIMULATION_TIMELINE_MARKS,
      timerId: null,
    };
    this._subscribers = new Set();
  }

  initialize() {
    this.seek(0);
    return this;
  }

  subscribe(callback) {
    this._subscribers.add(callback);
    callback(this.getState());
    return () => this._subscribers.delete(callback);
  }

  getState() {
    return { ...this._state, frame: this._frames[this._state.currentMinute] || null };
  }

  setFrames(frames) {
    this._frames = frames || createMockTemporalFrames();
    this._emit();
  }

  play() {
    if (this._state.playing) return;
    this._state.playing = true;
    this._scheduleTick();
    this._emit();
  }

  pause() {
    this._state.playing = false;
    if (this._state.timerId) {
      clearInterval(this._state.timerId);
      this._state.timerId = null;
    }
    this._emit();
  }

  reset() {
    this.pause();
    this.seek(0);
  }

  seek(minute) {
    const snapped = this._snapMinute(minute);
    this._state.currentMinute = snapped;
    this._applyFrame(this._frames[snapped]);
    EventBus.emit('simulation:timeline', this.getState());
    this._emit();
  }

  _scheduleTick() {
    if (this._state.timerId) clearInterval(this._state.timerId);
    this._state.timerId = setInterval(() => {
      const marks = this._state.marks;
      const idx = marks.indexOf(this._state.currentMinute);
      const nextIdx = idx >= 0 ? idx + 1 : 0;
      if (nextIdx >= marks.length) {
        this.pause();
        return;
      }
      this.seek(marks[nextIdx]);
    }, Math.max(500, 1500 / this._state.playbackSpeed));
  }

  _snapMinute(minute) {
    const value = Math.max(0, Math.min(SIMULATION_TIMELINE_MAX, Number(minute) || 0));
    return this._state.marks.reduce((best, mark) => (
      Math.abs(mark - value) < Math.abs(best - value) ? mark : best
    ), this._state.marks[0]);
  }

  _applyFrame(frame) {
    if (!frame?.layers) return;
    Object.entries(frame.layers).forEach(([layerKey, geojson]) => {
      DeckGLEngine.setLayerData(layerKey, geojson);
    });
    EventBus.emit('simulation:frame', frame);
  }

  _emit() {
    const snapshot = this.getState();
    this._subscribers.forEach((cb) => cb(snapshot));
  }
}

export default new TemporalSimulationEngine();
