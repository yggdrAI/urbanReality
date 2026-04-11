export function createLogger(name) {
  return {
    info: (...a) => console.log(`[${name}]`, ...a),
    warn: (...a) => console.warn(`[${name}]`, ...a),
    error: (...a) => console.error(`[${name}]`, ...a),
  };
}
