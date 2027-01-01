/**
 * Auth slice for Zustand store
 * Persists to localStorage
 */
export const createAuthSlice = (set, get) => ({
  // ── State ──
  isAuthenticated: false,
  user: null,
  token: null,
  isLoading: false,
  error: null,
  isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
  lastSyncTime: null,

  // ── Actions ── Login with email/password
  login: async (email, password, remember = true) => {
    set({ isLoading: true, error: null });
    try {
      const response = await fetch(`${import.meta.env.VITE_BACKEND_URL || ''}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });

      const data = await response.json();
      if (!response.ok) {
        const message = data.msg || data.error || 'Invalid email or password';
        throw new Error(message);
      }

      const accessToken = data.accessToken || data.token;
      if (!accessToken || !data.user) throw new Error('Invalid authentication response');
      const user = data.user;

      const storage = remember ? localStorage : sessionStorage;
      const other = remember ? sessionStorage : localStorage;
      other.removeItem('auth-token');
      other.removeItem('auth-user');
      storage.setItem('auth-token', accessToken);
      storage.setItem('auth-user', JSON.stringify(user));

      set({
        isAuthenticated: true,
        user,
        token: accessToken,
        isLoading: false,
        lastSyncTime: new Date().toISOString(),
      });

      return data.user;
    } catch (error) {
      const message = error.message || 'Login failed';
      set({
        isLoading: false,
        error: message,
        isAuthenticated: false,
      });
      throw error;
    }
  },

  // Sign up with email/password
  signup: async (email, password, name) => {
    set({ isLoading: true, error: null });
    try {
      const response = await fetch(`${import.meta.env.VITE_BACKEND_URL || ''}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, password }),
      });

      const data = await response.json();
      if (!response.ok) {
        const message = data.msg || data.error || 'Signup failed';
        throw new Error(message);
      }

      // Registration acknowledges an email challenge, it is not a session.
      set({ isLoading: false });
      return data;
    } catch (error) {
      const message = error.message || 'Signup failed';
      set({
        isLoading: false,
        error: message,
        isAuthenticated: false,
      });
      throw error;
    }
  },

  // Google OAuth login
  loginWithGoogle: async (googleToken) => {
    set({ isLoading: true, error: null });
    try {
      const response = await fetch(`${import.meta.env.VITE_BACKEND_URL || ''}/api/auth/google`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: googleToken }),
      });

      const data = await response.json();
      if (!response.ok) {
        const message = data.msg || data.error || 'Google login failed';
        throw new Error(message);
      }

      localStorage.setItem('auth-token', data.token);
      localStorage.setItem('auth-user', JSON.stringify(data.user));

      set({
        isAuthenticated: true,
        user: data.user,
        token: data.token,
        isLoading: false,
        lastSyncTime: new Date().toISOString(),
      });

      return data.user;
    } catch (error) {
      const message = error.message || 'Google login failed';
      set({
        isLoading: false,
        error: message,
        isAuthenticated: false,
      });
      throw error;
    }
  },

  // Logout
  logout: () => {
    sessionStorage.removeItem('auth-token');
    sessionStorage.removeItem('auth-user');
    localStorage.removeItem('auth-token');
    localStorage.removeItem('auth-user');
    set({
      isAuthenticated: false,
      user: null,
      token: null,
      error: null,
      lastSyncTime: null,
    });
  },

  // Restore session from localStorage
  restoreSession: () => {
    try {
      const storage = sessionStorage.getItem('auth-token') ? sessionStorage : localStorage;
      const token = storage.getItem('auth-token');
      const userJson = storage.getItem('auth-user');
      
      if (token && userJson) {
        const user = JSON.parse(userJson);
        set({
          token,
          user,
          isAuthenticated: true,
          lastSyncTime: new Date().toISOString(),
        });
      }
    } catch (error) {
      // Clear corrupted session
      sessionStorage.removeItem('auth-token');
    sessionStorage.removeItem('auth-user');
    localStorage.removeItem('auth-token');
      localStorage.removeItem('auth-user');
    }
  },

  // Update user avatar
  updateAvatar: (avatarUrl) => {
    const state = get();
    if (state.user) {
      const updatedUser = { ...state.user, avatar: avatarUrl };
      localStorage.setItem('auth-user', JSON.stringify(updatedUser));
      set({ user: updatedUser });
    }
  },

  // Update user profile
  updateProfile: async (updates) => {
    set({ isLoading: true, error: null });
    try {
      // Simulate API call
      await new Promise(resolve => setTimeout(resolve, 800));
      
      const state = get();
      if (state.user) {
        const updatedUser = { ...state.user, ...updates };
        localStorage.setItem('auth-user', JSON.stringify(updatedUser));
        set({
          user: updatedUser,
          isLoading: false,
          lastSyncTime: new Date().toISOString(),
        });
        return updatedUser;
      }
    } catch (error) {
      set({
        isLoading: false,
        error: error.message || 'Profile update failed',
      });
      throw error;
    }
  },

  // Set online/offline status
  setOnlineStatus: (isOnline) => {
    set({ isOnline });
  },

  // Clear error
  clearError: () => {
    set({ error: null });
  },
});
