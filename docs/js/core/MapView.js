/**
 * @file MapView.js
 * @brief Shared Leaflet.js map controller supporting multi-tracker markers and trajectories.
 */

const TRACK_COLORS = ['#06b6d4', '#f59e0b', '#10b981', '#a855f7', '#ec4899', '#3b82f6'];

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export class MapView {
  /**
   * @param {string} mapId DOM element ID for the Leaflet container.
   * @param {Object} [options]
   * @param {[number, number]} [options.defaultCenter=[46.2276, 2.2137]]
   * @param {number} [options.defaultZoom=5]
   * @param {number} [options.maxPoints=50]
   */
  constructor(mapId, { defaultCenter = [46.2276, 2.2137], defaultZoom = 5, maxPoints = 50 } = {}) {
    this.mapId = mapId;
    this.defaultCenter = defaultCenter;
    this.defaultZoom = defaultZoom;
    this.maxPoints = maxPoints;

    this.map = null;
    this.markers = {};
    this.trajectories = {};
    this.polylines = {};
    this.lastPos = null;
  }

  /**
   * Lazily initializes the Leaflet map instance if the target element exists.
   */
  init() {
    if (this.map) return;
    const container = document.getElementById(this.mapId);
    if (!container || typeof window.L === 'undefined') return;

    this.map = window.L.map(this.mapId).setView(this.defaultCenter, this.defaultZoom);

    const darkOsm = window.L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      maxZoom: 19,
      className: 'map-tiles-dark'
    });

    const satellite = window.L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      {
        attribution: 'Tiles &copy; Esri',
        maxZoom: 19
      }
    );

    darkOsm.addTo(this.map);

    window.L.control.layers(
      {
        'Sombre (OSM)': darkOsm,
        Satellite: satellite
      },
      null,
      { position: 'topright' }
    ).addTo(this.map);
  }

  /**
   * Recalculates Leaflet viewport bounds after container visibility changes.
   */
  invalidateSize() {
    this.map?.invalidateSize();
  }

  /**
   * Centers the map on explicit coordinates.
   * @param {number} lat
   * @param {number} lon
   * @param {number} [zoom=14]
   */
  setView(lat, lon, zoom = 14) {
    this.map?.setView([lat, lon], zoom);
  }

  /**
   * Updates or creates a tracker marker, trajectory polyline, and popup.
   * @param {string} trackerName
   * @param {Object} data
   * @param {Object} [options]
   * @param {string|null} [options.activeTrackerName=null]
   * @param {boolean} [options.autoCenter=false]
   * @param {string} [options.lang='fr']
   */
  updateTrackerPosition(trackerName, data, { activeTrackerName = null, autoCenter = false, lang = 'fr' } = {}) {
    const lat = Number(data.lat);
    const lon = Number(data.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
    if ((lat === 0 && lon === 0) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return;

    this.init();
    this.lastPos = { lat, lon };
    const pos = [lat, lon];

    if (!this.trajectories[trackerName]) {
      this.trajectories[trackerName] = [];
    }
    const isFirstPoint = this.trajectories[trackerName].length === 0;

    this.trajectories[trackerName].push(pos);
    if (this.trajectories[trackerName].length > this.maxPoints) {
      this.trajectories[trackerName].shift();
    }

    if (!this.map) return;

    if (!this.polylines[trackerName]) {
      const colorIdx = (Object.keys(this.trajectories).length - 1) % TRACK_COLORS.length;
      this.polylines[trackerName] = window.L.polyline(this.trajectories[trackerName], {
        color: TRACK_COLORS[colorIdx],
        weight: 3,
        opacity: 0.85,
        lineJoin: 'round'
      }).addTo(this.map);
    } else {
      this.polylines[trackerName].setLatLngs(this.trajectories[trackerName]);
    }

    const popupHtml = this.buildPopupHtml(trackerName, data, lang);
    if (!this.markers[trackerName]) {
      this.markers[trackerName] = window.L.marker(pos).addTo(this.map);
      this.markers[trackerName].bindPopup(popupHtml);
      if (!activeTrackerName || trackerName === activeTrackerName) {
        this.markers[trackerName].openPopup();
      }
    } else {
      this.markers[trackerName].setLatLng(pos);
      this.markers[trackerName].setPopupContent(popupHtml);
    }

    const iconEl = this.markers[trackerName]?._icon;
    if (iconEl) {
      iconEl.classList.remove('wasp-pulse');
      void iconEl.offsetWidth;
      iconEl.classList.add('wasp-pulse');
    }

    const isFocused = !activeTrackerName || trackerName === activeTrackerName;
    if (autoCenter || (isFocused && isFirstPoint)) {
      const targetZoom = isFirstPoint && this.map.getZoom() < 10 ? 14 : this.map.getZoom();
      this.map.setView(pos, targetZoom);
    }
  }

  /**
   * Centers the map on a specific tracker marker and opens its popup.
   * @param {string} trackerName
   */
  focusTracker(trackerName) {
    const marker = this.markers[trackerName];
    if (!marker || !this.map) return;
    const latLng = marker.getLatLng();
    const targetZoom = this.map.getZoom() < 10 ? 14 : this.map.getZoom();
    this.map.setView(latLng, targetZoom);
    marker.openPopup();
  }

  /**
   * Removes a single tracker's marker and trajectory from the map.
   * @param {string} trackerName
   */
  removeTracker(trackerName) {
    if (this.map) {
      if (this.markers[trackerName]) {
        this.map.removeLayer(this.markers[trackerName]);
      }
      if (this.polylines[trackerName]) {
        this.map.removeLayer(this.polylines[trackerName]);
      }
    }
    delete this.markers[trackerName];
    delete this.polylines[trackerName];
    delete this.trajectories[trackerName];
  }

  /**
   * Clears all markers and trajectories from the map.
   */
  clear() {
    Object.keys(this.markers).forEach((name) => this.removeTracker(name));
    this.lastPos = null;
  }

  /**
   * @private
   */
  buildPopupHtml(trackerName, data, lang) {
    const alt = Number.isFinite(data.alt) ? `${data.alt.toFixed(1)} m` : '--';
    const spd = Number.isFinite(data.spd) ? `${data.spd.toFixed(1)} km/h` : '--';
    const cog = Number.isFinite(data.cog) ? `${data.cog.toFixed(1)}°` : '--';
    const fixText = data.gpsFix
      ? (lang === 'en' ? 'Valid Fix' : 'Fix valide')
      : (lang === 'en' ? 'No Fix' : 'Pas de fix');
    const timeStr = data.utc > 0
      ? new Date(data.utc * 1000).toLocaleTimeString()
      : (lang === 'en' ? 'Unknown' : 'Inconnue');

    const apidLabel = data.apid !== undefined ? ` (APID: ${escapeHtml(data.apid)})` : '';
    const modeLine = data.mode !== undefined
      ? `<br><strong>Mode:</strong> ${data.mode === 1 ? (lang === 'en' ? 'Eco' : 'Éco') : (lang === 'en' ? 'Flight' : 'Vol')}`
      : '';

    return `
      <div class="map-popup">
        <span class="map-popup-title">Tracker WASP: ${escapeHtml(trackerName)}${apidLabel}</span>
        <strong>Altitude:</strong> ${escapeHtml(alt)}<br>
        <strong>${lang === 'en' ? 'Speed' : 'Vitesse'}:</strong> ${escapeHtml(spd)}<br>
        <strong>${lang === 'en' ? 'Heading (COG)' : 'Cap (COG)'}:</strong> ${escapeHtml(cog)}<br>
        <strong>GPS Fix:</strong> ${escapeHtml(fixText)}${modeLine}<br>
        <strong>${lang === 'en' ? 'GPS Time' : 'Heure GPS'}:</strong> ${escapeHtml(timeStr)}
      </div>
    `;
  }
}
