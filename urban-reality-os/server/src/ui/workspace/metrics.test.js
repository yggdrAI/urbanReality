import test from 'node:test';
import assert from 'node:assert/strict';
import {summarize,parseCoordinates} from './metrics.js';
import {surfaceToGeoJSON} from '../../adapters/aqiForecastAdapter.js';

test('station mean excludes missing, invalid and out-of-scale AQI but accepts zero',()=>{
  const stations=[0,null,100,501,-1,undefined].map(current_aqi=>({current_aqi}));
  const summary=summarize({stations},'current');
  assert.equal(summary.mean,50);
  assert.equal(summary.bins[0].count,1);
  assert.equal(summary.bins[1].count,1);
});
test('missing forecast never falls back to observed AQI',()=>{
  const stations=[{current_aqi:90, forecasts:{h3:{predicted_aqi:121,timestamp:'2024-01-01T01:00:00Z'}}}];
  assert.equal(summarize({stations},3).rows[0].kind,'Past forecast');
  assert.equal(summarize({stations},6).mean,null);
});
test('source and age label fresh estimates and old observations independently',()=>{
  const now=Date.parse('2026-01-01T06:00:00Z');
  const stations=['CPCB','CAMS','CPCB'].map((current_source,i)=>({current_source,current_status:'fresh',current_aqi:100,timestamp:new Date(now-i*7200000).toISOString()}));
  assert.deepEqual(summarize({stations},'current',now).rows.map(r=>r.kind),['Observation','Estimate','Stale / historical']);
});
test('coordinate search and geometry exclude invalid coordinates',()=>{
  assert.deepEqual(parseCoordinates('28.6, 77.1'),{lat:28.6,lng:77.1});
  assert.deepEqual(parseCoordinates('-122 45'),{lng:-122,lat:45});
  assert.equal(parseCoordinates('91 190'),null);
  assert.equal(surfaceToGeoJSON({stations:[{latitude:null,longitude:0},{latitude:99,longitude:75}]}).features.length,0);
});
