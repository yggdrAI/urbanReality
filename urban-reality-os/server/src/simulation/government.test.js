import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DATA_KINDS, claimForKind, CLAIM } from './intelligence/provenance.js';
import { layerCatalog, readinessReport, AUTHORITY_WEIGHT } from './intelligence/authority.js';
import { validateGeoJSON, clearUploads, registerUpload } from './intelligence/importer.js';
import { fileDecision, recordObservation, listDecisions, briefText } from './intelligence/decisions.js';
import { cityCascade } from './intelligence/operations.js';
import { CityModel } from './intelligence/CityModel.js';
import { buildDependencyGraph } from './intelligence/dependencyGraph.js';
import { reason } from './intelligence/knowledgeGraph.js';

const model = CityModel.build({ aqiStations: [] });

describe('claim contract', () => {
  it('does not call reference data observed or derived', () => {
    assert.equal(claimForKind(DATA_KINDS.REFERENCE), CLAIM.UNKNOWN);
    assert.equal(claimForKind(DATA_KINDS.MODELED), CLAIM.DERIVED);
    assert.equal(claimForKind(DATA_KINDS.LIVE), CLAIM.OBSERVED);
    assert.equal(claimForKind(DATA_KINDS.FORECAST), CLAIM.PREDICTED);
    assert.equal(claimForKind(DATA_KINDS.SIMULATED), CLAIM.SIMULATED);
  });
});

describe('data authority', () => {
  it('keeps the shipped NCR pack out of the authoritative class', () => {
    const layers = layerCatalog({ model, live: { status: 'idle', surfaceMeta: null } });
    const byId = Object.fromEntries(layers.map((l) => [l.id, l]));
    assert.equal(byId.wards.authority, 'missing');
    assert.equal(byId.roads.authority, 'screening');
    assert.equal(byId.schools.authority, 'missing');
    assert.equal(byId.hospitals.authority, 'screening');
    assert.ok(layers.every((l) => l.authority !== 'authoritative'));
    for (const l of layers) assert.ok(l.score <= AUTHORITY_WEIGHT[l.authority] + 1e-9);
    const report = readinessReport(layers);
    assert.ok(report.overall < 0.55, report.overall);
    assert.match(report.formula, /screening 0.45/);
  });
});

describe('region importer', () => {
  it('rejects a non-4326 file and will not self-certify without an agency', () => {
    const bad = validateGeoJSON('wards', JSON.stringify({
      type: 'FeatureCollection',
      crs: { type: 'name', properties: { name: 'EPSG:3857' } },
      features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [77.2, 28.6] }, properties: { name: 'A' } }],
    }));
    assert.equal(bad.ok, false);
    const ok = validateGeoJSON('wards', JSON.stringify({
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        properties: { name: 'Ward A', ward_id: 'W1' },
        geometry: { type: 'Polygon', coordinates: [[[77.2, 28.6], [77.22, 28.6], [77.22, 28.62], [77.2, 28.62], [77.2, 28.6]]] },
      }],
    }));
    assert.equal(ok.ok, true);
    assert.equal(ok.record.authority, 'derived');
    const official = validateGeoJSON('wards', JSON.stringify({
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        properties: { name: 'Ward A' },
        geometry: { type: 'Polygon', coordinates: [[[77.2, 28.6], [77.22, 28.6], [77.22, 28.62], [77.2, 28.62], [77.2, 28.6]]] },
      }],
    }), { agency: 'Municipal Corporation', acquired: '2024-01-01', license: 'government work' });
    assert.equal(official.record.authority, 'authoritative');
    clearUploads();
  });

  it('a registered ward layer replaces the missing slot', () => {
    const v = validateGeoJSON('wards', JSON.stringify({
      type: 'FeatureCollection',
      features: [{
        type: 'Feature',
        properties: { name: 'Ward A', ward_id: 'W1' },
        geometry: { type: 'Polygon', coordinates: [[[77.2, 28.6], [77.22, 28.6], [77.22, 28.62], [77.2, 28.62], [77.2, 28.6]]] },
      }],
    }), { agency: 'Municipal Corporation', acquired: '2024-01-01' });
    registerUpload('wards', v.record, v.geojson);
    const layers = layerCatalog({ model, live: null, uploads: new Map([['wards', v.record]]) });
    assert.equal(layers.find((l) => l.id === 'wards').authority, 'authoritative');
    clearUploads();
  });
});

describe('decision records', () => {
  it('stores an observation and the model error without seeding examples', () => {
    const before = listDecisions().length;
    const rec = fileDecision({ question: 'Where should a hospital go near Dwarka?', title: 'Hospital near Dwarka', summary: 'Candidate B', impacts: [{ metric: 'Coverage', label: '+12%' }] });
    assert.match(rec.id, /^UR-\d{4}-\d{5}$/);
    const updated = recordObservation(rec.id, { metric: 'flood exposure %', predicted: -31, observed: -24, officer: 'Duty officer' });
    assert.equal(updated.error, -7);
    assert.equal(updated.status, 'OBSERVED');
    assert.equal(updated.stage, 'EVALUATE');
    assert.match(briefText(updated), /predicted − observed/);
    assert.equal(listDecisions().length, before + 1);
  });
});

describe('cascade and graph classes', () => {
  it('labels rainfall-to-response steps as hypotheses', () => {
    const c = cityCascade(model, { rainfallPct: 80, trafficPct: 15 });
    assert.ok(c.steps.every((s) => s.klass === 'causal_hypothesis'));
    assert.ok(c.steps.some((s) => s.id === 'flood' && s.deltaPct != null));
    assert.match(c.note, /hypothesis/i);
  });

  it('separates structural, exposure, dependency, and causal facts', () => {
    const z = model.zones.find((x) => x.cityId === 'delhi');
    const kg = reason(model, buildDependencyGraph(model), { zoneId: z.id });
    const classes = new Set(kg.facts.map((f) => f.klass));
    assert.ok(classes.has('structural'));
    assert.ok(classes.has('exposure'));
    assert.ok(classes.has('causal_hypothesis'));
  });
});
