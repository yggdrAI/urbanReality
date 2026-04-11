import { createStore } from 'zustand/vanilla';

const HOVER_OPEN_DELAY = 150;
const HOVER_CLOSE_DELAY = 250;

class LayerInteractionEngine {
  constructor() {
    this.store = createStore(() => ({
      activeLayer: null,
      hoveredLayer: null,
      expandedMenu: null,
    }));

    this._openTimer = null;
    this._closeTimer = null;
    this._root = null;
    this._boundOutside = this._handleOutsidePointer.bind(this);
  }

  getState() {
    return this.store.getState();
  }

  subscribe(listener) {
    return this.store.subscribe(listener);
  }

  subscribeSelector(selector, callback) {
    let prev = selector(this.store.getState());
    return this.store.subscribe((nextState) => {
      const next = selector(nextState);
      if (Object.is(prev, next)) return;
      const old = prev;
      prev = next;
      callback(next, old);
    });
  }

  _set(partial) {
    this.store.setState(partial, false);
  }

  _clearTimers() {
    if (this._openTimer) {
      clearTimeout(this._openTimer);
      this._openTimer = null;
    }
    if (this._closeTimer) {
      clearTimeout(this._closeTimer);
      this._closeTimer = null;
    }
  }

  bindRoot(rootNode) {
    if (this._root === rootNode) return;
    if (this._root) {
      document.removeEventListener('pointerdown', this._boundOutside, true);
    }
    this._root = rootNode || null;
    if (this._root) {
      document.addEventListener('pointerdown', this._boundOutside, true);
    }
  }

  _handleOutsidePointer(event) {
    if (!this._root) return;
    if (this._root.contains(event.target)) return;
    this.closeAll();
  }

  onLayerEnter(layerId) {
    this._set({ hoveredLayer: layerId });
    if (layerId !== 'environment') return;

    if (this._closeTimer) {
      clearTimeout(this._closeTimer);
      this._closeTimer = null;
    }
    if (this._openTimer) clearTimeout(this._openTimer);
    this._openTimer = setTimeout(() => {
      this._set({ expandedMenu: 'environment' });
      this._openTimer = null;
    }, HOVER_OPEN_DELAY);
  }

  onLayerLeave(layerId) {
    const { hoveredLayer } = this.getState();
    if (hoveredLayer === layerId) this._set({ hoveredLayer: null });
    if (layerId !== 'environment') return;

    if (this._openTimer) {
      clearTimeout(this._openTimer);
      this._openTimer = null;
    }
    if (this._closeTimer) clearTimeout(this._closeTimer);
    this._closeTimer = setTimeout(() => {
      this._set({ expandedMenu: null });
      this._closeTimer = null;
    }, HOVER_CLOSE_DELAY);
  }

  onMenuEnter(menuId) {
    if (menuId !== 'environment') return;
    if (this._closeTimer) {
      clearTimeout(this._closeTimer);
      this._closeTimer = null;
    }
    this._set({ expandedMenu: 'environment' });
  }

  onMenuLeave(menuId) {
    if (menuId !== 'environment') return;
    if (this._closeTimer) clearTimeout(this._closeTimer);
    this._closeTimer = setTimeout(() => {
      this._set({ expandedMenu: null, hoveredLayer: null });
      this._closeTimer = null;
    }, HOVER_CLOSE_DELAY);
  }

  toggleMenu(menuId) {
    const { expandedMenu } = this.getState();
    this._set({ expandedMenu: expandedMenu === menuId ? null : menuId });
  }

  activateLayer(layerId) {
    this._set({ activeLayer: layerId, expandedMenu: null, hoveredLayer: null });
  }

  closeAll() {
    this._clearTimers();
    this._set({ expandedMenu: null, hoveredLayer: null });
  }
}

export default new LayerInteractionEngine();
