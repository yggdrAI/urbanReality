import * as THREE from 'three';
import maplibregl from 'maplibre-gl';
import { createLogger } from '../core/Logger';
import { terrainEngine } from '../engines/TerrainEngine';

const log = createLogger('WaterSurfaceRenderer');

const GRID_SIZE = 96;
const WATER_SCALE = 0.95;

const SIM_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const SIM_FRAG = /* glsl */ `
  precision highp float;

  uniform sampler2D uWaterTex;
  uniform sampler2D uSeedTex;
  uniform sampler2D uHeightTex;
  uniform sampler2D uDrainTex;
  uniform vec2 uTexel;
  uniform float uRain;
  uniform float uWaterLevel;
  uniform float uDelta;
  uniform float uUseSeed;

  varying vec2 vUv;

  float waterAt(vec2 uv) {
    return texture2D(uWaterTex, uv).r;
  }

  float heightAt(vec2 uv) {
    return texture2D(uHeightTex, uv).r;
  }

  float drainAt(vec2 uv) {
    return texture2D(uDrainTex, uv).r;
  }

  void main() {
    if (uUseSeed > 0.5) {
      gl_FragColor = texture2D(uSeedTex, vUv);
      return;
    }

    float centerWater = waterAt(vUv);
    float centerHeight = heightAt(vUv);
    float centerDrain = drainAt(vUv);

    float leftSurface = heightAt(vUv + vec2(-uTexel.x, 0.0)) + waterAt(vUv + vec2(-uTexel.x, 0.0));
    float rightSurface = heightAt(vUv + vec2(uTexel.x, 0.0)) + waterAt(vUv + vec2(uTexel.x, 0.0));
    float upSurface = heightAt(vUv + vec2(0.0, uTexel.y)) + waterAt(vUv + vec2(0.0, uTexel.y));
    float downSurface = heightAt(vUv + vec2(0.0, -uTexel.y)) + waterAt(vUv + vec2(0.0, -uTexel.y));

    float avgSurface = (leftSurface + rightSurface + upSurface + downSurface) * 0.25;
    float currentSurface = centerHeight + centerWater * WATER_SCALE;

    float diffusion = clamp((avgSurface - currentSurface) * 0.35, -0.08, 0.12);
    float pooling = smoothstep(-0.04, 0.06, avgSurface - currentSurface) * 0.04;
    float rainfall = uRain * (0.004 + (1.0 - centerDrain) * 0.008) * uDelta;
    float drainage = centerDrain * uWaterLevel * 0.016 * uDelta;

    float nextWater = clamp(centerWater + diffusion + pooling + rainfall - drainage, 0.0, 1.0);

    gl_FragColor = vec4(nextWater, centerHeight, centerDrain, 1.0);
  }
`;

const WATER_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldPos;

  void main() {
    vUv = uv;
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorldPos = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const WATER_FRAG = /* glsl */ `
  precision highp float;

  uniform sampler2D uWaterTex;
  uniform sampler2D uHeightTex;
  uniform vec2 uTexel;
  uniform float uTime;
  uniform float uWaterLevel;
  uniform vec3 uSunDir;

  varying vec2 vUv;
  varying vec3 vWorldPos;

  float sampleWater(vec2 uv) {
    return texture2D(uWaterTex, uv).r;
  }

  float sampleHeight(vec2 uv) {
    return texture2D(uHeightTex, uv).r;
  }

  vec3 computeNormal(vec2 uv) {
    float hL = sampleHeight(uv + vec2(-uTexel.x, 0.0)) + sampleWater(uv + vec2(-uTexel.x, 0.0)) * 0.7;
    float hR = sampleHeight(uv + vec2(uTexel.x, 0.0)) + sampleWater(uv + vec2(uTexel.x, 0.0)) * 0.7;
    float hD = sampleHeight(uv + vec2(0.0, -uTexel.y)) + sampleWater(uv + vec2(0.0, -uTexel.y)) * 0.7;
    float hU = sampleHeight(uv + vec2(0.0, uTexel.y)) + sampleWater(uv + vec2(0.0, uTexel.y)) * 0.7;

    vec3 n = normalize(vec3((hL - hR) * 3.5, (hD - hU) * 3.5, 1.0));
    return n;
  }

  void main() {
    float depth = sampleWater(vUv);
    float terrain = sampleHeight(vUv);
    vec3 normal = computeNormal(vUv);

    float light = max(dot(normal, normalize(uSunDir)), 0.0);
    float fresnel = pow(1.0 - max(dot(normal, vec3(0.0, 0.0, 1.0)), 0.0), 3.0);

    float edge = abs(sampleWater(vUv + vec2(uTexel.x, 0.0)) - sampleWater(vUv + vec2(-uTexel.x, 0.0)))
      + abs(sampleWater(vUv + vec2(0.0, uTexel.y)) - sampleWater(vUv + vec2(0.0, -uTexel.y)));
    float foam = smoothstep(0.06, 0.24, edge + depth * 0.5);

    vec3 deepWater = vec3(0.01, 0.07, 0.15);
    vec3 shallowWater = vec3(0.02, 0.35, 0.52);
    vec3 reflection = mix(vec3(0.06, 0.10, 0.18), vec3(0.34, 0.56, 0.74), clamp(light, 0.0, 1.0));
    vec3 baseWater = mix(deepWater, shallowWater, smoothstep(0.0, 0.75, depth));
    vec3 color = mix(baseWater, reflection, clamp(fresnel * 0.7, 0.0, 1.0));

    float wetSurface = smoothstep(0.02, 0.16, depth);
    color = mix(color * 0.6, color, wetSurface);
    color += foam * vec3(0.88, 0.96, 1.0) * 0.45;
    color += vec3(0.02, 0.05, 0.08) * terrain * 0.02;

    float alpha = clamp(depth * 0.92 + foam * 0.25 + uWaterLevel * 0.06, 0.08, 0.95);
    gl_FragColor = vec4(color, alpha);
  }
`;

function createDataTexture(size, data) {
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.needsUpdate = true;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  return texture;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export default class WaterSurfaceRenderer {
  constructor() {
    this._map = null;
    this._renderer = null;
    this._displayScene = new THREE.Scene();
    this._displayCamera = new THREE.Camera();
    this._simScene = new THREE.Scene();
    this._simCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this._displayMesh = null;
    this._simMesh = null;
    this._bounds = null;
    this._visible = false;
    this._initialized = false;
    this._size = GRID_SIZE;
    this._needsMapRebuild = true;
    this._needsWaterSeed = true;
    this._currentTime = 0;
    this._lastFrameAt = 0;
    this._accumulator = 0;
    this._year = 2026;
    this._rainfall = 0.5;
    this._waterLevel = 1.0;
    this._floodData = { type: 'FeatureCollection', features: [] };
    this._waterTargets = null;
    this._heightTexture = null;
    this._drainTexture = null;
    this._waterTexture = null;
    this._simMaterial = null;
    this._displayMaterial = null;
    this._plane = null;
    this._meshBounds = null;
    this._sunDir = new THREE.Vector3(-0.2, 0.95, 0.25);
    this._texel = new THREE.Vector2(1 / this._size, 1 / this._size);
  }

  get customLayer() {
    return {
      id: 'terrain-water-surface',
      type: 'custom',
      renderingMode: '3d',
      onAdd: (map, gl) => this._onAdd(map, gl),
      render: (gl, matrix) => this._render(gl, matrix),
      onRemove: () => this.destroy(),
    };
  }

  setVisible(visible) {
    this._visible = !!visible;
    this._map?.triggerRepaint?.();
  }

  setYear(year) {
    const nextYear = Number(year);
    if (!Number.isFinite(nextYear)) return;
    this._year = nextYear;
    this._needsMapRebuild = true;
    this._map?.triggerRepaint?.();
  }

  setRainfall(rainfallMmHr, waterLevel = 1.0) {
    const nextRain = Number(rainfallMmHr);
    const nextWaterLevel = Number(waterLevel);
    if (Number.isFinite(nextRain)) this._rainfall = clamp(nextRain, 0, 240) / 120;
    if (Number.isFinite(nextWaterLevel)) this._waterLevel = clamp(nextWaterLevel, 0.2, 4.0);
    this._map?.triggerRepaint?.();
  }

  setBounds(bounds) {
    if (!bounds) return;
    this._bounds = {
      west: bounds.west,
      east: bounds.east,
      south: bounds.south,
      north: bounds.north,
    };
    this._needsMapRebuild = true;
    this._map?.triggerRepaint?.();
  }

  setFloodData(featureCollection, bounds = null) {
    this._floodData = featureCollection || { type: 'FeatureCollection', features: [] };
    if (bounds) this.setBounds(bounds);
    this._needsWaterSeed = true;
    this._map?.triggerRepaint?.();
  }

  resetSimulation() {
    this._needsWaterSeed = true;
    this._accumulator = 0;
    this._currentTime = 0;
    this._map?.triggerRepaint?.();
  }

  _onAdd(map, gl) {
    this._map = map;
    try {
      this._renderer = new THREE.WebGLRenderer({
        canvas: map.getCanvas(),
        context: gl,
        antialias: true,
      });
      this._renderer.autoClear = false;
      this._renderer.outputColorSpace = THREE.SRGBColorSpace;
      this._renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this._renderer.toneMappingExposure = 1.0;

      this._simMaterial = new THREE.ShaderMaterial({
        vertexShader: SIM_VERT,
        fragmentShader: SIM_FRAG,
        uniforms: {
          uWaterTex: { value: null },
          uSeedTex: { value: null },
          uHeightTex: { value: null },
          uDrainTex: { value: null },
          uTexel: { value: this._texel.clone() },
          uRain: { value: this._rainfall },
          uWaterLevel: { value: this._waterLevel },
          uDelta: { value: 0.016 },
          uUseSeed: { value: 0 },
        },
      });

      this._displayMaterial = new THREE.ShaderMaterial({
        vertexShader: WATER_VERT,
        fragmentShader: WATER_FRAG,
        transparent: true,
        depthWrite: false,
        uniforms: {
          uWaterTex: { value: null },
          uHeightTex: { value: null },
          uTexel: { value: this._texel.clone() },
          uTime: { value: 0 },
          uWaterLevel: { value: this._waterLevel },
          uSunDir: { value: this._sunDir.clone() },
        },
      });

      this._plane = new THREE.PlaneGeometry(1, 1, 1, 1);
      this._displayMesh = new THREE.Mesh(this._plane, this._displayMaterial);
      this._displayScene.add(this._displayMesh);

      const simPlane = new THREE.PlaneGeometry(2, 2, 1, 1);
      this._simMesh = new THREE.Mesh(simPlane, this._simMaterial);
      this._simScene.add(this._simMesh);

      this._createRenderTargets();
      this._needsMapRebuild = true;
      this._initialized = true;
      log.info('WaterSurfaceRenderer initialized');
    } catch (error) {
      log.warn('WaterSurfaceRenderer init failed:', error);
    }
  }

  _createRenderTargets() {
    this._disposeRenderTargets();

    const options = {
      type: THREE.UnsignedByteType,
      format: THREE.RGBAFormat,
      depthBuffer: false,
      stencilBuffer: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
    };

    this._waterTargets = {
      read: new THREE.WebGLRenderTarget(this._size, this._size, options),
      write: new THREE.WebGLRenderTarget(this._size, this._size, options),
    };
    this._waterTargets.read.texture.generateMipmaps = false;
    this._waterTargets.write.texture.generateMipmaps = false;
  }

  _disposeRenderTargets() {
    if (this._waterTargets) {
      this._waterTargets.read?.dispose();
      this._waterTargets.write?.dispose();
      this._waterTargets = null;
    }
    this._disposeTexture(this._heightTexture);
    this._disposeTexture(this._drainTexture);
    this._disposeTexture(this._waterTexture);
    this._heightTexture = null;
    this._drainTexture = null;
    this._waterTexture = null;
  }

  _disposeTexture(texture) {
    if (texture?.dispose) texture.dispose();
  }

  _ensureMaps(map) {
    if (!map || !this._bounds) return false;
    if (!this._needsMapRebuild && this._heightTexture && this._drainTexture && this._waterTexture) {
      return true;
    }

    const size = this._size;
    const heightData = new Uint8Array(size * size * 4);
    const drainData = new Uint8Array(size * size * 4);
    const waterData = new Uint8Array(size * size * 4);

    const { west, east, south, north } = this._bounds;
    const centerLat = (south + north) * 0.5;
    const centerLng = (west + east) * 0.5;
    const terrainSamples = new Float32Array(size * size);
    let minElevation = Number.POSITIVE_INFINITY;
    let maxElevation = Number.NEGATIVE_INFINITY;

    for (let y = 0; y < size; y += 1) {
      const lat = south + ((north - south) * y) / (size - 1);
      for (let x = 0; x < size; x += 1) {
        const lng = west + ((east - west) * x) / (size - 1);
        const metrics = terrainEngine.getTerrainMetrics(map, { lng, lat }, { year: this._year, builtDensity: 0.65 });
        const elevation = Number(metrics.elevation) || 0;
        terrainSamples[y * size + x] = elevation;
        if (elevation < minElevation) minElevation = elevation;
        if (elevation > maxElevation) maxElevation = elevation;
      }
    }

    const range = Math.max(1, maxElevation - minElevation);
    const lowWaterBias = [];
    const features = Array.isArray(this._floodData?.features) ? this._floodData.features : [];
    for (const feature of features) {
      const coords = feature?.geometry?.coordinates;
      if (!Array.isArray(coords) || coords.length < 2) continue;
      lowWaterBias.push({
        lng: Number(coords[0]),
        lat: Number(coords[1]),
        depth: clamp(Number(feature?.properties?.depth) || 0.3, 0, 3),
        trace: clamp(Number(feature?.properties?.trace) || 0.5, 0, 1),
      });
    }

    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const index = y * size + x;
        const elevation = terrainSamples[index];
        const heightNorm = clamp((elevation - minElevation) / range, 0, 1);

        const left = terrainSamples[y * size + Math.max(0, x - 1)];
        const right = terrainSamples[y * size + Math.min(size - 1, x + 1)];
        const up = terrainSamples[Math.max(0, y - 1) * size + x];
        const down = terrainSamples[Math.min(size - 1, y + 1) * size + x];
        const slope = Math.abs(right - left) + Math.abs(up - down);
        const slopeNorm = clamp(slope / (range * 0.08 + 1e-6), 0, 1);
        const drainage = clamp(1 - heightNorm * 0.65 + slopeNorm * 0.2, 0, 1);

        let seed = (1 - heightNorm) * 0.12;
        const lng = west + ((east - west) * x) / (size - 1);
        const lat = south + ((north - south) * y) / (size - 1);
        for (const point of lowWaterBias) {
          const dx = (lng - point.lng) / Math.max(1e-6, east - west);
          const dy = (lat - point.lat) / Math.max(1e-6, north - south);
          const distance = Math.sqrt(dx * dx + dy * dy);
          const spread = Math.exp(-distance * distance * 60.0) * point.depth * (0.25 + point.trace * 0.45);
          seed += spread;
        }

        const heightByte = Math.round(heightNorm * 255);
        const drainByte = Math.round(drainage * 255);
        const waterByte = Math.round(clamp(seed, 0, 1) * 255);

        const offset = index * 4;
        heightData[offset] = heightByte;
        heightData[offset + 1] = heightByte;
        heightData[offset + 2] = heightByte;
        heightData[offset + 3] = 255;

        drainData[offset] = drainByte;
        drainData[offset + 1] = drainByte;
        drainData[offset + 2] = drainByte;
        drainData[offset + 3] = 255;

        waterData[offset] = waterByte;
        waterData[offset + 1] = 0;
        waterData[offset + 2] = 0;
        waterData[offset + 3] = 255;
      }
    }

    this._heightTexture = createDataTexture(size, heightData);
    this._drainTexture = createDataTexture(size, drainData);
    this._waterTexture = createDataTexture(size, waterData);

    this._simMaterial.uniforms.uWaterTex.value = this._waterTargets.read.texture;
    this._simMaterial.uniforms.uSeedTex.value = this._waterTexture;
    this._simMaterial.uniforms.uHeightTex.value = this._heightTexture;
    this._simMaterial.uniforms.uDrainTex.value = this._drainTexture;
    this._simMaterial.uniforms.uUseSeed.value = 1;
    this._displayMaterial.uniforms.uWaterTex.value = this._waterTargets.read.texture;
    this._displayMaterial.uniforms.uHeightTex.value = this._heightTexture;

    this._updatePlaneForBounds(map);
    this._needsMapRebuild = false;
    this._needsWaterSeed = false;
    return true;
  }

  _updatePlaneForBounds(map) {
    if (!map || !this._displayMesh || !this._bounds) return;

    const { west, east, south, north } = this._bounds;
    const centerLngLat = { lng: (west + east) * 0.5, lat: (south + north) * 0.5 };
    const center = maplibregl.MercatorCoordinate.fromLngLat(centerLngLat, 0);
    const westCoord = maplibregl.MercatorCoordinate.fromLngLat({ lng: west, lat: centerLngLat.lat }, 0);
    const eastCoord = maplibregl.MercatorCoordinate.fromLngLat({ lng: east, lat: centerLngLat.lat }, 0);
    const southCoord = maplibregl.MercatorCoordinate.fromLngLat({ lng: centerLngLat.lng, lat: south }, 0);
    const northCoord = maplibregl.MercatorCoordinate.fromLngLat({ lng: centerLngLat.lng, lat: north }, 0);

    const width = Math.max(1e-7, Math.abs(eastCoord.x - westCoord.x));
    const height = Math.max(1e-7, Math.abs(northCoord.y - southCoord.y));

    this._displayMesh.position.set(center.x, center.y, center.z + 0.00001);
    this._displayMesh.scale.set(width, height, 1);
    this._displayMesh.rotation.set(0, 0, 0);
    this._meshBounds = { width, height };
  }

  _stepSimulation(deltaSeconds) {
    if (!this._renderer || !this._waterTargets || !this._simMaterial) return;

    this._simMaterial.uniforms.uDelta.value = deltaSeconds;
    this._simMaterial.uniforms.uRain.value = this._rainfall;
    this._simMaterial.uniforms.uWaterLevel.value = this._waterLevel;

    const steps = deltaSeconds > 0.03 ? 2 : 1;
    for (let i = 0; i < steps; i += 1) {
      const source = this._waterTargets.read;
      const target = this._waterTargets.write;
      this._simMaterial.uniforms.uWaterTex.value = source.texture;
      this._simMaterial.uniforms.uUseSeed.value = this._needsWaterSeed ? 1 : 0;

      this._renderer.setRenderTarget(target);
      this._renderer.render(this._simScene, this._simCamera);
      this._renderer.setRenderTarget(null);

      const swap = this._waterTargets.read;
      this._waterTargets.read = this._waterTargets.write;
      this._waterTargets.write = swap;
      this._simMaterial.uniforms.uWaterTex.value = this._waterTargets.read.texture;
      this._needsWaterSeed = false;
      this._simMaterial.uniforms.uUseSeed.value = 0;
    }

    this._displayMaterial.uniforms.uWaterTex.value = this._waterTargets.read.texture;
  }

  _render(gl, matrix) {
    if (!this._renderer || !this._visible) return;

    const map = this._map;
    if (!map) return;

    const now = performance.now();
    const deltaSeconds = this._lastFrameAt ? clamp((now - this._lastFrameAt) / 1000, 0.008, 0.05) : 0.016;
    this._lastFrameAt = now;
    this._currentTime += deltaSeconds;

    if (!this._bounds) {
      const bounds = map.getBounds?.();
      if (bounds) {
        this.setBounds({
          west: bounds.getWest(),
          east: bounds.getEast(),
          south: bounds.getSouth(),
          north: bounds.getNorth(),
        });
      }
    }

    if (this._needsMapRebuild || this._needsWaterSeed || !this._waterTargets) {
      if (!this._ensureMaps(map)) return;
    }

    this._stepSimulation(deltaSeconds);

    this._displayMaterial.uniforms.uTime.value = this._currentTime;
    this._displayMaterial.uniforms.uWaterLevel.value = this._waterLevel;
    this._displayMaterial.uniforms.uSunDir.value.copy(this._sunDir);
    this._displayMaterial.uniforms.uTexel.value.set(1 / this._size, 1 / this._size);

    this._displayCamera.projectionMatrix = new THREE.Matrix4().fromArray(matrix);
    this._displayCamera.projectionMatrixInverse.copy(this._displayCamera.projectionMatrix).invert();

    this._renderer.resetState();
    this._renderer.render(this._displayScene, this._displayCamera);
    this._map.triggerRepaint?.();
  }

  destroy() {
    this._visible = false;
    this._initialized = false;

    this._displayScene.remove(this._displayMesh);
    this._simScene.remove(this._simMesh);

    this._displayMesh?.geometry?.dispose?.();
    this._simMesh?.geometry?.dispose?.();
    this._displayMaterial?.dispose?.();
    this._simMaterial?.dispose?.();

    this._disposeRenderTargets();

    if (this._renderer) {
      this._renderer.dispose();
      this._renderer = null;
    }

    this._displayMesh = null;
    this._simMesh = null;
    this._displayMaterial = null;
    this._simMaterial = null;
    this._map = null;
  }
}
