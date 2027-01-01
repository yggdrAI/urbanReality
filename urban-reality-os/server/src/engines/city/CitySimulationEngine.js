import EventBus from '../../core/EventBus';
import { createLogger } from '../../core/Logger';
import MapEngine from '../MapEngine';
import ZoningEngine from './ZoningEngine';
import CitizenEngine from './CitizenEngine';
import UtilityNetworkEngine from './UtilityNetworkEngine';
import ServiceCoverageEngine from './ServiceCoverageEngine';
import ConstructionEngine from './ConstructionEngine';
import EconomyEngine from './EconomyEngine';
import { bootstrapCityBuilder, applyEconomyNetToBudget } from './CityBuilderBootstrap';
import { CommandBus, placeAssetCommand } from '../../simulation/index.js';

const log = createLogger('CitySimulationEngine');

const SPEED_MULTIPLIERS = { paused: 0, slow: 0.5, normal: 1, fast: 3, ultra: 8 };

class CitySimulationEngine {
  constructor() {
    this.zoning = new ZoningEngine();
    this.citizens = new CitizenEngine();
    this.utilities = new UtilityNetworkEngine();
    this.services = new ServiceCoverageEngine();
    this.construction = new ConstructionEngine();
    this.economy = new EconomyEngine();

    this._state = {
      initialized: false,
      running: false,
      speed: 'normal',
      gameDay: 1,
      gameTime: 8,
      buildEngine: null,
      map: null,
      trafficEngine: null,
      lastTick: 0,
      accumulator: 0,
      tickInterval: 1000 / 10,
      frameHandle: 0,
      maxConstructionStarts: 2,
    };

    this._offHandlers = [];
  }

  initialize({ buildEngine = null, map = null, trafficEngine = null } = {}) {
    if (this._state.initialized) {
      if (buildEngine) this._state.buildEngine = buildEngine;
      if (map) this._state.map = map;
      if (trafficEngine) this._state.trafficEngine = trafficEngine;
      return this;
    }

    this._state.buildEngine = buildEngine;
    this._state.map = map;
    this._state.trafficEngine = trafficEngine;

    const onBuildConfirmed = () => this._syncFromBuild();
    const onBuildRemoved = () => this._syncFromBuild();
    const onZoningPainted = () => this._syncFromBuild();

    EventBus.on('build:confirmed', onBuildConfirmed);
    EventBus.on('build:removed', onBuildRemoved);
    EventBus.on('zoning:painted', onZoningPainted);

    this._offHandlers.push(
      () => EventBus.off('build:confirmed', onBuildConfirmed),
      () => EventBus.off('build:removed', onBuildRemoved),
      () => EventBus.off('zoning:painted', onZoningPainted),
    );

    const onConstructionComplete = (data) => {
      const be = this._state.buildEngine;
      if (!be || !data?.location) return;
      // Route auto-develop through CommandBus (PlaceAsset + autoDevelop flag)
      CommandBus.dispatch(
        placeAssetCommand({
          type: data.buildingType,
          location: data.location,
          map: this._state.map,
          autoDevelop: true,
          source: 'autoDevelop',
        }),
        { buildEngine: be, map: this._state.map, cityEngine: this },
      ).then((result) => {
        if (result?.success) {
          this.zoning.completeDevelopment(data.site?.zoneKey);
          this._syncFromBuild();
        }
      }).catch((err) => {
        log.warn('Auto-develop PlaceAsset failed', err?.message || err);
      });
    };
    EventBus.on('construction:completed', onConstructionComplete);
    this._offHandlers.push(() => EventBus.off('construction:completed', onConstructionComplete));

    this._syncFromBuild();
    bootstrapCityBuilder({
      buildEngine: this._state.buildEngine,
      citySimulationEngine: this,
      map: this._state.map,
    });
    this._state.initialized = true;
    log.info('City simulation initialized');
    return this;
  }

  _syncFromBuild() {
    const placements = this._state.buildEngine?.getPlacements?.() || [];
    this.zoning.syncRoadCells(placements.filter((p) => p.type === 'road'));

    const trafficSnap = this._state.trafficEngine?.getTrafficSnapshot?.() || {};
    const traffic = trafficSnap.metrics || {};

    this.utilities.syncFromPlacements(placements, this.zoning._zones);
    this.services.syncFromPlacements(placements, this.citizens.population);

    this.zoning.updateDemand({
      population: this.citizens.population,
      employment: this.economy.employment,
      services: this.services.coverage,
      traffic,
      economy: this.economy.getSnapshot(),
    });

    this.citizens.syncPopulation(
      Math.max(500, placements.filter((p) => p.type === 'residential' || p.type === 'mixeduse').length * 120
        + this.zoning.getSnapshot().counts.residential * 80),
      this.zoning._zones,
      this.services.coverage,
      traffic,
      this.utilities.getSnapshot(),
    );
  }

  start() {
    if (this._state.running) return;
    this._state.running = true;
    this._state.lastTick = performance.now();
    this._loop();
    EventBus.emit('city:simulation-started');
  }

  stop() {
    this._state.running = false;
    if (this._state.frameHandle) {
      cancelAnimationFrame(this._state.frameHandle);
      this._state.frameHandle = 0;
    }
    EventBus.emit('city:simulation-stopped');
  }

  setSpeed(speed) {
    if (!SPEED_MULTIPLIERS[speed]) speed = 'normal';
    this._state.speed = speed;
    EventBus.emit('city:speed-changed', { speed });
  }

  pause() {
    this.setSpeed('paused');
  }

  paintZone(location, zoneType, density = 'medium', brushRadius = 1) {
    return this.zoning.paintZone(location, zoneType, density, brushRadius);
  }

  eraseZone(location, brushRadius = 1) {
    return this.zoning.eraseZone(location, brushRadius);
  }

  _loop() {
    if (!this._state.running) return;

    const now = performance.now();
    const dt = now - this._state.lastTick;
    this._state.lastTick = now;

    const mult = SPEED_MULTIPLIERS[this._state.speed] || 0;
    if (mult > 0) {
      this._state.accumulator += dt * mult;
      while (this._state.accumulator >= this._state.tickInterval) {
        this._state.accumulator -= this._state.tickInterval;
        this._tick(this._state.tickInterval);
      }
    }

    this._state.frameHandle = requestAnimationFrame(() => this._loop());
  }

  _tick(dtMs) {
    const dayFraction = (dtMs / 1000) * 0.02;
    this._state.gameTime += dayFraction * 2;
    if (this._state.gameTime >= 24) {
      this._state.gameTime -= 24;
      this._state.gameDay += 1;
    }

    const trafficSnap = this._state.trafficEngine?.getTrafficSnapshot?.() || {};
    const traffic = trafficSnap.metrics || {};

    this.zoning.updateDemand({
      population: this.citizens.population,
      employment: this.economy.employment,
      services: this.services.coverage,
      traffic,
      economy: this.economy.getSnapshot(),
    });

    this._processConstruction();
    this.construction.tick(dtMs);
    this.citizens.tick({ traffic, services: this.services.coverage, utilities: this.utilities.getSnapshot() });

    const serviceSnap = this.services.getSnapshot();
    const econResult = this.economy.tick({
      population: this.citizens.population,
      zones: { ...this.zoning.demand },
      services: { count: serviceSnap.services, coverage: serviceSnap.avgCoverage, ...this.services.coverage },
      traffic,
      dayFraction,
    });

    applyEconomyNetToBudget(
      this._state.buildEngine,
      this.economy,
      econResult?.net ?? 0,
    );

    EventBus.emit('city:tick', this.getSnapshot());

    if (this._state.map) {
      MapEngine?.setTime?.(this._state.gameTime);
    }
  }

  _processConstruction() {
    const developable = this.zoning.getDevelopableZones();
    let started = 0;

    for (const zone of developable) {
      if (started >= this._state.maxConstructionStarts) break;
      if (this.construction.sites.has(zone.key)) continue;

      const loc = this.zoning.cellToLocation(zone.cell);
      this.zoning.markDeveloping(zone.key, 0.01);
      this.construction.startSite({ zoneKey: zone.key, zone, location: loc });
      started += 1;
    }

    for (const [key, site] of this.construction.sites) {
      this.zoning.markDeveloping(key, site.progress);
    }
  }

  getSnapshot() {
    const budget = this._state.buildEngine?.getBudget?.() ?? this.economy.treasury;
    this.economy.treasury = budget;
    const economy = { ...this.economy.getSnapshot(), treasury: budget };
    return {
      day: this._state.gameDay,
      time: this._state.gameTime,
      speed: this._state.speed,
      running: this._state.running,
      population: this.citizens.population,
      happiness: this.citizens.happiness,
      demand: { ...this.zoning.demand },
      economy,
      utilities: this.utilities.getSnapshot(),
      services: this.services.getSnapshot(),
      construction: this.construction.getSnapshot(),
      citizens: this.citizens.getSnapshot(),
      zoning: this.zoning.getSnapshot(),
    };
  }

  dispose() {
    this.stop();
    this._offHandlers.forEach((fn) => fn());
    this._offHandlers = [];
    this._state.initialized = false;
  }
}

const citySimulationEngine = new CitySimulationEngine();
export default citySimulationEngine;
