/**
 * Probe WebGL availability before MapLibre boots.
 * Chrome with hardware acceleration off reports GL_VENDOR=Disabled.
 */

export function probeWebGL() {
  if (typeof document === 'undefined') {
    return { ok: false, software: false, message: 'WebGL probe unavailable (SSR).' };
  }

  const canvas = document.createElement('canvas');
  const attrs = {
    antialias: false,
    alpha: true,
    depth: true,
    stencil: true,
    failIfMajorPerformanceCaveat: false,
    powerPreference: 'default',
  };

  let gl = null;
  try {
    gl = canvas.getContext('webgl2', attrs) || canvas.getContext('webgl', attrs) || canvas.getContext('experimental-webgl', attrs);
  } catch (err) {
    return {
      ok: false,
      software: false,
      message: err?.message || 'WebGL context creation threw.',
    };
  }

  if (!gl) {
    return {
      ok: false,
      software: false,
      message:
        'WebGL is disabled in this browser. Enable hardware acceleration (Chrome → Settings → System), then reload. Sandboxed / embedded browsers often block WebGL.',
    };
  }

  const vendor = String(gl.getParameter(gl.VENDOR) || '');
  const renderer = String(gl.getParameter(gl.RENDERER) || '');
  const disabled =
    /disabled/i.test(vendor) ||
    /disabled/i.test(renderer) ||
    vendor === '0xffff' ||
    renderer.includes('Disabled');

  if (disabled) {
    return {
      ok: false,
      software: false,
      vendor,
      renderer,
      message:
        'WebGL is disabled (GPU reported Disabled). Turn on hardware acceleration in your browser, or open the app in a normal Chrome/Edge window (not a sandboxed preview), then reload.',
    };
  }

  const software = /swiftshader|llvmpipe|software/i.test(renderer);
  return { ok: true, software, vendor, renderer, message: null };
}

export function formatMapInitError(err) {
  const raw = typeof err === 'string' ? err : err?.message || String(err || 'Map failed to start');
  if (/webgl|GL_VENDOR|GL_RENDERER|BindToCurrentSequence/i.test(raw)) {
    return (
      'Map could not start: WebGL is unavailable. Enable Chrome hardware acceleration '
      + '(Settings → System), close sandboxed previews, then reload this page.'
    );
  }
  return raw.length > 280 ? `${raw.slice(0, 280)}…` : raw;
}
