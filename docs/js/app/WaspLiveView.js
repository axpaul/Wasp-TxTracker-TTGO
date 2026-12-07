/**
 * @file WaspLiveView.js
 * @brief Manages the 6 live WASP transmitter telemetry widgets on Wasp-TX.
 */

export class WaspLiveView {
  constructor() {
    this.statAlt = document.getElementById('stat-alt');
    this.statSpd = document.getElementById('stat-spd');
    this.statSat = document.getElementById('stat-sat');
    this.statTemp = document.getElementById('stat-temp');
    this.statBat = document.getElementById('stat-bat');
    this.statFix = document.getElementById('stat-fix');
  }

  /**
   * Updates all 6 widgets from a decoded binary WASP payload.
   * @param {Object} data
   * @param {string} [lang='fr']
   */
  updateFromDecoded(data, lang = 'fr') {
    if (this.statAlt) this.statAlt.textContent = data.alt.toFixed(1);
    if (this.statSpd) this.statSpd.textContent = data.spd.toFixed(1);
    if (this.statSat) this.statSat.textContent = String(data.numSats);
    if (this.statTemp) this.statTemp.textContent = data.temp.toFixed(1);
    if (this.statBat) this.statBat.textContent = data.vbat.toFixed(2);

    if (this.statFix) {
      const modeText = data.mode === 1
        ? (lang === 'en' ? 'Eco' : 'Éco')
        : (lang === 'en' ? 'Flight' : 'Vol');
      this.statFix.classList.remove('stat-val--ok', 'stat-val--err');
      if (data.gpsFix) {
        this.statFix.textContent = `${lang === 'en' ? 'Valid' : 'Valide'} (${modeText})`;
        this.statFix.classList.add('stat-val--ok');
      } else {
        this.statFix.textContent = `${lang === 'en' ? 'No Fix' : 'Aucun Fix'} (${modeText})`;
        this.statFix.classList.add('stat-val--err');
      }
    }
  }

  /**
   * Updates available widgets from a `[TX]` plain-text fallback line.
   * @param {Object} parsed
   */
  updateFromTextLine(parsed) {
    if (this.statAlt && parsed.alt) this.statAlt.textContent = parseFloat(parsed.alt).toFixed(1);
    if (this.statSpd && parsed.spd) this.statSpd.textContent = parseFloat(parsed.spd).toFixed(1);
    if (this.statSat && parsed.sat) this.statSat.textContent = parsed.sat;
    if (this.statTemp && parsed.temp) this.statTemp.textContent = parseFloat(parsed.temp).toFixed(1);
    if (this.statBat && parsed.bat) this.statBat.textContent = (parseFloat(parsed.bat) / 1000).toFixed(2);
  }

  /**
   * Resets all widgets to their idle placeholder state.
   */
  reset() {
    [this.statAlt, this.statSpd, this.statSat, this.statTemp, this.statBat].forEach((el) => {
      if (el) el.textContent = '--';
    });
    if (this.statFix) {
      this.statFix.textContent = '--';
      this.statFix.classList.remove('stat-val--ok', 'stat-val--err');
    }
  }
}
