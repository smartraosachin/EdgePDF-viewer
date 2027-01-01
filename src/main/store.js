const fs = require('node:fs');
const path = require('node:path');

const MAX_RECENT_FILES = 12;

/**
 * Create a lightweight JSON store backed by a file inside Electron's userData directory.
 */
function createStore(filePath) {
  const defaultState = {
    recentFiles: [],
    windowBounds: {
      width: 1280,
      height: 840,
      isMaximized: false,
    },
    preferences: {
      windowedZoomMode: 'fit-width',
      nightPaper: false,
      trimMargins: false,
      sidebarOpen: false,
    },
  };

  function readState() {
    try {
      if (!fs.existsSync(filePath)) return structuredClone(defaultState);
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      return {
        recentFiles: Array.isArray(parsed.recentFiles) ? parsed.recentFiles : [],
        windowBounds: {
          ...defaultState.windowBounds,
          ...(parsed.windowBounds && typeof parsed.windowBounds === 'object' ? parsed.windowBounds : {}),
        },
        preferences: {
          ...defaultState.preferences,
          ...(parsed.preferences && typeof parsed.preferences === 'object' ? parsed.preferences : {}),
        },
      };
    } catch {
      return structuredClone(defaultState);
    }
  }

  function writeState(state) {
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, JSON.stringify(state, null, 2), 'utf8');
    } catch {
      // Ignore non-fatal persistence errors
    }
  }

  return {
    getRecentFiles() {
      return readState().recentFiles.filter((item) => item && typeof item.path === 'string' && fs.existsSync(item.path));
    },

    recordRecentFile(entry) {
      if (!entry || !entry.path) return [];
      const state = readState();
      const normalized = path.resolve(entry.path);
      const existing = state.recentFiles.find((item) => path.resolve(item.path) === normalized);
      const merged = {
        path: normalized,
        name: entry.name || path.basename(normalized),
        lastPage: Number.isFinite(entry.lastPage) ? Math.max(1, Math.trunc(entry.lastPage)) : (existing?.lastPage || 1),
        totalPages: Number.isFinite(entry.totalPages) ? Math.max(1, Math.trunc(entry.totalPages)) : (existing?.totalPages || 0),
        lastOpenedAt: Date.now(),
      };
      const filtered = state.recentFiles.filter((item) => path.resolve(item.path) !== normalized);
      state.recentFiles = [merged, ...filtered].slice(0, MAX_RECENT_FILES);
      writeState(state);
      return state.recentFiles;
    },

    updateRecentFilePage(targetPath, lastPage, totalPages) {
      if (!targetPath) return;
      const state = readState();
      const normalized = path.resolve(targetPath);
      const idx = state.recentFiles.findIndex((item) => path.resolve(item.path) === normalized);
      if (idx === -1) return;
      state.recentFiles[idx].lastPage = Math.max(1, Math.trunc(lastPage || 1));
      if (Number.isFinite(totalPages) && totalPages > 0) {
        state.recentFiles[idx].totalPages = Math.trunc(totalPages);
      }
      writeState(state);
    },

    removeRecentFile(targetPath) {
      if (!targetPath) return [];
      const state = readState();
      const normalized = path.resolve(targetPath);
      state.recentFiles = state.recentFiles.filter((item) => path.resolve(item.path) !== normalized);
      writeState(state);
      return state.recentFiles;
    },

    getWindowBounds() {
      return readState().windowBounds;
    },

    saveWindowBounds(bounds) {
      const state = readState();
      state.windowBounds = { ...state.windowBounds, ...bounds };
      writeState(state);
    },

    getPreferences() {
      return readState().preferences;
    },

    savePreferences(partialPrefs) {
      const state = readState();
      state.preferences = { ...state.preferences, ...partialPrefs };
      writeState(state);
      return state.preferences;
    },
  };
}

module.exports = { createStore };
