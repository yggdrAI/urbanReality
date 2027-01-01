/** Unsigned workspace role. Action gates read this. It does not identify a person. */
let role = 'all';
const listeners = new Set();

export function getSessionRole() {
  return role;
}

export function setSessionRole(next) {
  role = next || 'all';
  for (const fn of listeners) {
    try { fn(role); } catch { /* isolate */ }
  }
  return role;
}

export function subscribeSessionRole(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
