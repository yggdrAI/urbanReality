/**
 * Unit tests for NASA fire map layer helpers (no MapLibre runtime required).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  formatFirePopupHtml,
} from './aqiFireMapLayers.js';

describe('aqiFireMapLayers', () => {
  it('formats NASA VIIRS popup without claiming confirmed stubble burning', () => {
    const html = formatFirePopupHtml({
      label: 'Potential Crop-Residue Burning',
      classification: 'potential_crop_residue_burning',
      acquisitionTime: '2024-11-05T08:30:00Z',
      satellite: 'N',
      frp: 12.5,
      confidence: 0.8,
      confidence_band: 'high',
    });
    assert.match(html, /NASA VIIRS FIRE/);
    assert.match(html, /Potential Crop-Residue Burning/);
    assert.match(html, /NASA FIRMS/);
    assert.match(html, /12\.5/);
    assert.doesNotMatch(html, /confirmed stubble burning caused/i);
    assert.match(html, /not confirmed stubble burning/i);
  });

  it('defaults to Satellite Fire Detection label', () => {
    const html = formatFirePopupHtml({
      classification: 'satellite_fire_detection',
      frp: 3,
      confidence: 0.3,
      confidence_band: 'low',
      satellite: 'N',
    });
    assert.match(html, /Satellite Fire Detection/);
  });
});
