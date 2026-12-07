/**
 * @file StorageManager.js
 * @brief Shared LocalStorage and optional IndexedDB persistence helper.
 */

export class StorageManager {
  /**
   * @param {Object} [options]
   * @param {string|null} [options.dbName=null] Optional IndexedDB database name.
   * @param {number} [options.dbVersion=1]
   * @param {string} [options.storeName='frames']
   */
  constructor({ dbName = null, dbVersion = 1, storeName = 'frames' } = {}) {
    this.dbName = dbName;
    this.dbVersion = dbVersion;
    this.storeName = storeName;
    this.dbInstance = null;
  }

  /**
   * Reads a raw string from LocalStorage.
   * @param {string} key
   * @param {string} [fallback='']
   * @returns {string}
   */
  getString(key, fallback = '') {
    try {
      return localStorage.getItem(key) ?? fallback;
    } catch (_) {
      return fallback;
    }
  }

  /**
   * Writes a raw string to LocalStorage.
   * @param {string} key
   * @param {string} value
   */
  setString(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch (err) {
      console.error(`LocalStorage setString failed for ${key}:`, err);
    }
  }

  /**
   * Reads and parses JSON from LocalStorage.
   * @param {string} key
   * @param {*} [fallback=null]
   * @returns {*}
   */
  getJson(key, fallback = null) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (err) {
      console.error(`LocalStorage getJson failed for ${key}:`, err);
      return fallback;
    }
  }

  /**
   * Serializes and writes JSON to LocalStorage.
   * @param {string} key
   * @param {*} value
   */
  setJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (err) {
      console.error(`LocalStorage setJson failed for ${key}:`, err);
    }
  }

  /**
   * Removes a key from LocalStorage.
   * @param {string} key
   */
  remove(key) {
    try {
      localStorage.removeItem(key);
    } catch (_) {
      // Ignore storage removal errors
    }
  }

  /**
   * @private
   * @returns {Promise<IDBDatabase|null>}
   */
  getDB() {
    if (!this.dbName || typeof indexedDB === 'undefined') {
      return Promise.resolve(null);
    }
    if (this.dbInstance) {
      return Promise.resolve(this.dbInstance);
    }

    return new Promise((resolve, reject) => {
      const request = indexedDB.open(this.dbName, this.dbVersion);

      request.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains(this.storeName)) {
          db.createObjectStore(this.storeName, { keyPath: 'index' });
        }
      };

      request.onsuccess = (event) => {
        this.dbInstance = event.target.result;
        resolve(this.dbInstance);
      };

      request.onerror = (event) => {
        reject(event.target.error);
      };
    });
  }

  /**
   * Persists a single frame record into IndexedDB.
   * @param {Object} frame
   */
  async saveFrame(frame) {
    try {
      const db = await this.getDB();
      if (!db) return;
      await new Promise((resolve, reject) => {
        const tx = db.transaction(this.storeName, 'readwrite');
        const req = tx.objectStore(this.storeName).put(frame);
        req.onsuccess = () => resolve(true);
        req.onerror = () => reject(req.error);
      });
    } catch (err) {
      console.error('IndexedDB saveFrame failed:', err);
    }
  }

  /**
   * Loads all persisted frames sorted ascending by index.
   * @returns {Promise<Array>}
   */
  async loadFrames() {
    try {
      const db = await this.getDB();
      if (!db) return [];
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(this.storeName, 'readonly');
        const req = tx.objectStore(this.storeName).getAll();
        req.onsuccess = () => {
          const frames = req.result || [];
          frames.sort((a, b) => a.index - b.index);
          resolve(frames);
        };
        req.onerror = () => reject(req.error);
      });
    } catch (err) {
      console.error('IndexedDB loadFrames failed:', err);
      return [];
    }
  }

  /**
   * Clears all persisted frames from IndexedDB.
   */
  async clearFrames() {
    try {
      const db = await this.getDB();
      if (!db) return;
      await new Promise((resolve, reject) => {
        const tx = db.transaction(this.storeName, 'readwrite');
        const req = tx.objectStore(this.storeName).clear();
        req.onsuccess = () => resolve(true);
        req.onerror = () => reject(req.error);
      });
    } catch (err) {
      console.error('IndexedDB clearFrames failed:', err);
    }
  }
}
