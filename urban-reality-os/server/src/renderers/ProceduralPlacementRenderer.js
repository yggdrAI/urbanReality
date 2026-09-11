/**
 * ProceduralPlacementRenderer — WebGL custom layer for player-placed buildings
 * with window grids and night emissive lighting.
 */
import maplibregl from 'maplibre-gl';
import { createLogger } from '../core/Logger';

const log = createLogger('ProceduralPlacementRenderer');

const BUILDING_HEIGHTS = {
  residential: 14, commercial: 42, mixeduse: 36, industrial: 22,
  hospital: 28, school: 18, metro: 12, bushub: 8, solarplant: 6,
  greenery: 4, drainage: 3, powerplant: 16, waterplant: 10,
  policestation: 14, firestation: 12, windfarm: 20,
};

const VERT = `
precision highp float;
attribute vec3 aPos;
attribute vec3 aNormal;
attribute float aFaceType;
attribute vec3 aColor;
uniform mat4 uMatrix;
varying vec3 vNormal;
varying float vFaceType;
varying vec3 vColor;
varying vec3 vWorldPos;
void main() {
  vNormal = aNormal;
  vFaceType = aFaceType;
  vColor = aColor;
  vWorldPos = aPos;
  gl_Position = uMatrix * vec4(aPos, 1.0);
}`;

const FRAG = `
precision highp float;
varying vec3 vNormal;
varying float vFaceType;
varying vec3 vColor;
varying vec3 vWorldPos;
uniform vec3 uSunDir;
uniform float uSunIntensity;
uniform float uNightGlow;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

void main() {
  vec3 n = normalize(vNormal);
  float ndl = max(dot(n, uSunDir), 0.0);
  vec3 base = vColor * (0.35 + ndl * uSunIntensity * 0.65);

  if (vFaceType < 3.5) {
    float band = fract(vWorldPos.z * 2.8);
    float window = step(0.12, band) * step(band, 0.88);
    float lit = hash(floor(vec2(vWorldPos.x * 80.0, vWorldPos.y * 80.0)));
    base += vec3(1.0, 0.9, 0.65) * window * lit * uNightGlow * 0.9;
  }

  gl_FragColor = vec4(base * (0.78 + 0.22 * ndl), 0.94);
}`;

function parseColor(hex) {
  const h = String(hex || '#94a3b8').replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
}

function addQuad(buf, p0, p1, p2, p3, normal, faceType, color) {
  for (const tri of [[p0, p1, p2], [p0, p2, p3]]) {
    for (const p of tri) {
      buf.push(p[0], p[1], p[2], normal[0], normal[1], normal[2], faceType, color[0], color[1], color[2]);
    }
  }
}

function mercatorBox(map, lng0, lat0, lng1, lat1, heightM, color) {
  const mpu = maplibregl.MercatorCoordinate.fromLngLat([lng0, lat0], 0).meterInMercatorCoordinateUnits();
  const z1 = heightM * mpu;
  const sw = maplibregl.MercatorCoordinate.fromLngLat([lng0, lat0], 0);
  const se = maplibregl.MercatorCoordinate.fromLngLat([lng1, lat0], 0);
  const ne = maplibregl.MercatorCoordinate.fromLngLat([lng1, lat1], 0);
  const nw = maplibregl.MercatorCoordinate.fromLngLat([lng0, lat1], 0);
  const buf = [];
  const c = parseColor(color);
  addQuad(buf, [sw.x, sw.y, 0], [se.x, se.y, 0], [se.x, se.y, z1], [sw.x, sw.y, z1], [0, -1, 0], 0, c);
  addQuad(buf, [nw.x, nw.y, 0], [nw.x, nw.y, z1], [ne.x, ne.y, z1], [ne.x, ne.y, 0], [0, 1, 0], 1, c);
  addQuad(buf, [sw.x, sw.y, 0], [sw.x, sw.y, z1], [nw.x, nw.y, z1], [nw.x, nw.y, 0], [-1, 0, 0], 2, c);
  addQuad(buf, [se.x, se.y, 0], [ne.x, ne.y, 0], [ne.x, ne.y, z1], [se.x, se.y, z1], [1, 0, 0], 3, c);
  addQuad(buf, [sw.x, sw.y, z1], [se.x, se.y, z1], [ne.x, ne.y, z1], [nw.x, nw.y, z1], [0, 0, 1], 4, c);
  return buf;
}

export default class ProceduralPlacementRenderer {
  constructor() {
    this._placements = [];
    this._time = 10;
    this._map = null;
    this._program = null;
    this._vbo = null;
    this._vertCount = 0;
    this._dirty = true;

    this.customLayer = {
      id: 'procedural-placements',
      type: 'custom',
      renderingMode: '3d',
      onAdd: (map, gl) => this._onAdd(map, gl),
      render: (gl, matrix) => this._render(gl, matrix),
    };
  }

  setPlacements(placements = []) {
    this._placements = placements.filter((p) => p?.type !== 'road');
    this._dirty = true;
  }

  setTime(hour) {
    this._time = hour;
  }

  _onAdd(map, gl) {
    this._map = map;
    this._gl = gl;
    this._program = this._compile(gl, VERT, FRAG);
    this._vbo = gl.createBuffer();
    this._rebuild(gl);
  }

  _rebuild(gl) {
    if (!gl || !this._map) return;
    const gs = 0.001;
    let buf = [];

    for (const p of this._placements) {
      const heightM = BUILDING_HEIGHTS[p.type] || 12;
      const color = p.color || '#7dd3fc';
      const cells = p.cells || [];

      if (cells.length) {
        for (const cell of cells) {
          const west = cell.x * gs;
          const south = cell.y * gs;
          const east = (cell.x + 1) * gs;
          const north = (cell.y + 1) * gs;
          buf = buf.concat(mercatorBox(this._map, west, south, east, north, heightM, color));
        }
      } else if (p.location) {
        const [fw, fh] = p.footprint || [2, 2];
        buf = buf.concat(mercatorBox(
          this._map,
          p.location.lng,
          p.location.lat,
          p.location.lng + fw * gs,
          p.location.lat + fh * gs,
          heightM,
          color,
        ));
      }
    }

    this._vertCount = Math.floor(buf.length / 10);
    gl.bindBuffer(gl.ARRAY_BUFFER, this._vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(buf), gl.DYNAMIC_DRAW);
    this._dirty = false;
  }

  _render(gl, matrix) {
    if (!this._program || !this._vbo) return;
    if (this._dirty) this._rebuild(gl);
    if (this._vertCount < 3) return;

    const hour = this._time % 24;
    const sunElev = Math.max(0, Math.sin(((hour - 6) / 12) * Math.PI));
    const nightGlow = hour < 6 || hour > 19 ? 0.8 : 0.06;

    gl.useProgram(this._program);
    gl.uniformMatrix4fv(gl.getUniformLocation(this._program, 'uMatrix'), false, matrix);
    gl.uniform3f(gl.getUniformLocation(this._program, 'uSunDir'), 0.35, 0.25, Math.max(0.2, sunElev));
    gl.uniform1f(gl.getUniformLocation(this._program, 'uSunIntensity'), 0.45 + sunElev * 0.55);
    gl.uniform1f(gl.getUniformLocation(this._program, 'uNightGlow'), nightGlow);

    const stride = 40;
    gl.bindBuffer(gl.ARRAY_BUFFER, this._vbo);
    const attrs = [['aPos', 3, 0], ['aNormal', 3, 12], ['aFaceType', 1, 24], ['aColor', 3, 28]];
    for (const [name, size, off] of attrs) {
      const loc = gl.getAttribLocation(this._program, name);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, off);
    }

    const depthTest = gl.getParameter(gl.DEPTH_TEST);
    gl.enable(gl.DEPTH_TEST);
    gl.drawArrays(gl.TRIANGLES, 0, this._vertCount);
    if (!depthTest) gl.disable(gl.DEPTH_TEST);

    for (const [name] of attrs) {
      gl.disableVertexAttribArray(gl.getAttribLocation(this._program, name));
    }
  }

  _compile(gl, vs, fs) {
    const p = gl.createProgram();
    const v = gl.createShader(gl.VERTEX_SHADER);
    const f = gl.createShader(gl.FRAGMENT_SHADER);
    gl.shaderSource(v, vs);
    gl.shaderSource(f, fs);
    gl.compileShader(v);
    gl.compileShader(f);
    gl.attachShader(p, v);
    gl.attachShader(p, f);
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      log.warn('Shader link failed:', gl.getProgramInfoLog(p));
    }
    return p;
  }
}
