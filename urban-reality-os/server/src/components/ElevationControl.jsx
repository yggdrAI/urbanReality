import { useEffect } from 'react';
import MapboxElevationControl from '@watergis/mapbox-gl-elevation';
import '@watergis/mapbox-gl-elevation/css/styles.css';

// React wrapper to add elevation control to an existing map instance
// Props:
// - map: a maplibre-gl Map instance
// - url: tile URL template for elevation tiles (png)
// - options: options passed to the control (font, colors, fontSize, etc.)
export default function ElevationControl({ map, url, options = {}, position = 'top-right' }) {
  useEffect(() => {
    if (!map || !url) return undefined;

    const ctrl = new MapboxElevationControl(url, options);
    try {
      map.addControl(ctrl, position);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('Failed to add ElevationControl to map:', err);
    }

    return () => {
      try {
        map.removeControl(ctrl);
      } catch {}
    };
  }, [map, url, JSON.stringify(options), position]);

  return null;
}
