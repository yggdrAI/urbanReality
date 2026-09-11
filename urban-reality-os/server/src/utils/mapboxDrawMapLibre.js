import MapboxDraw from '@mapbox/mapbox-gl-draw';

let patched = false;

export function patchMapboxDrawForMapLibre() {
  if (patched || !MapboxDraw?.constants?.classes) return;
  const classes = MapboxDraw.constants.classes;
  classes.CANVAS = 'maplibregl-canvas';
  classes.CONTROL_BASE = 'maplibregl-ctrl';
  classes.CONTROL_PREFIX = 'maplibregl-ctrl-';
  classes.CONTROL_GROUP = 'maplibregl-ctrl-group';
  classes.ATTRIBUTION = 'maplibregl-ctrl-attrib';
  patched = true;
}

export default MapboxDraw;
