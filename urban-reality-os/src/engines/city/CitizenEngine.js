import EventBus from '../../core/EventBus';

const MAX_CITIZENS = 2000;
const SPAWN_BATCH = 8;

function randomId() {
  return `cit-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export default class CitizenEngine {
  constructor() {
    this.citizens = new Map();
    this.population = 0;
    this.happiness = 72;
    this.stats = { walking: 0, driving: 0, transit: 0 };
  }

  reset() {
    this.citizens.clear();
    this.population = 0;
    this.happiness = 72;
    this.stats = { walking: 0, driving: 0, transit: 0 };
  }

  syncPopulation(targetPop, zones = {}, services = {}, traffic = {}, utilities = {}) {
    const target = Math.min(MAX_CITIZENS, Math.floor(targetPop / 50));
    const deficit = target - this.citizens.size;

    if (deficit > 0) {
      for (let i = 0; i < Math.min(deficit, SPAWN_BATCH); i += 1) {
        this._spawnCitizen(zones, services);
      }
    } else if (deficit < -SPAWN_BATCH) {
      const remove = Math.min(-deficit, SPAWN_BATCH);
      const ids = Array.from(this.citizens.keys()).slice(0, remove);
      ids.forEach((id) => this.citizens.delete(id));
    }

    this.population = this.citizens.size * 50;
    this._updateHappiness(services, traffic, utilities);
    EventBus.emit('citizens:updated', this.getSnapshot());
  }

  _spawnCitizen(zones, services) {
    const zoneEntries = Array.from(zones.values?.() || zones);
    const home = zoneEntries.find((z) => z.type === 'residential' && z.development >= 1)
      || zoneEntries.find((z) => z.type === 'residential');

    const id = randomId();
    const education = Math.random() < (services.education || 0.3) ? 'college' : 'highschool';
    const transportPref = Math.random() < (services.transit || 0.2) ? 'transit' : 'car';

    this.citizens.set(id, {
      id,
      home: home?.cell || { x: 0, y: 0 },
      workplace: null,
      education,
      transportPref,
      happiness: 70 + Math.random() * 20,
      income: 28000 + Math.random() * 45000,
      needs: { health: 0.5, education: 0.4, leisure: 0.3, shopping: 0.4 },
      routine: 'home',
      routineProgress: 0,
    });
  }

  tick({ traffic = {}, services = {}, utilities = {} } = {}) {
    this.stats = { walking: 0, driving: 0, transit: 0 };
    const routines = ['home', 'commute', 'work', 'shop', 'leisure', 'return'];

    for (const citizen of this.citizens.values()) {
      citizen.routineProgress += 0.02 + Math.random() * 0.03;
      if (citizen.routineProgress >= 1) {
        const idx = routines.indexOf(citizen.routine);
        citizen.routine = routines[(idx + 1) % routines.length];
        citizen.routineProgress = 0;
      }

      if (citizen.routine === 'commute') {
        if (citizen.transportPref === 'transit' && (services.transit || 0) > 0.4) {
          this.stats.transit += 1;
        } else if ((traffic.congestion || 0) < 0.6) {
          this.stats.driving += 1;
        } else {
          this.stats.walking += 1;
        }
      }

      let h = citizen.happiness;
      h += ((services.health || 0) - 0.5) * 2;
      h += ((services.parks || 0) - 0.3) * 3;
      h -= (traffic.congestion || 0) * 8;
      h -= (1 - (utilities.coverage?.power || 1)) * 15;
      h -= (1 - (utilities.coverage?.water || 1)) * 10;
      citizen.happiness = Math.max(15, Math.min(99, h));
    }

    this._updateHappiness(services, traffic, utilities);
  }

  _updateHappiness(services, traffic, utilities) {
    if (!this.citizens.size) {
      this.happiness = 72;
      return;
    }
    let sum = 0;
    for (const c of this.citizens.values()) sum += c.happiness;
    this.happiness = Math.round(sum / this.citizens.size);
  }

  getSnapshot() {
    return {
      population: this.population,
      agents: this.citizens.size,
      happiness: this.happiness,
      stats: { ...this.stats },
    };
  }
}
