/**
 * @file TelemetryTableView.js
 * @brief Renders live NectarMC frames on Wasp-TX and provides CSV export.
 */

export class TelemetryTableView {
  constructor() {
    this.tbody = document.getElementById('telemetry-tbody');
    this.rowEmpty = document.getElementById('row-empty');
    this.frameIndex = 0;
    this.frames = [];
  }

  /**
   * Adds a decoded frame to history and prepends a row to the table (capped at 50 visible rows).
   * @param {Object} entry
   */
  appendFrame(entry) {
    this.frameIndex++;
    const record = {
      index: this.frameIndex,
      ...entry
    };
    this.frames.push(record);
    if (this.frames.length > 5000) this.frames.shift();

    if (!this.tbody) return;
    if (this.rowEmpty) {
      this.rowEmpty.classList.add('hidden');
      if (this.rowEmpty.parentNode === this.tbody) {
        this.rowEmpty.remove();
      }
    }

    this.tbody.prepend(this.createRow(record));
    while (this.tbody.children.length > 50) {
      this.tbody.lastElementChild.remove();
    }
  }

  /**
   * Clears all recorded frames and restores the empty placeholder row.
   */
  clear() {
    this.frameIndex = 0;
    this.frames = [];
    if (!this.tbody) return;
    this.tbody.innerHTML = '';
    if (this.rowEmpty) {
      this.rowEmpty.classList.remove('hidden');
      this.tbody.appendChild(this.rowEmpty);
    }
  }

  /**
   * Exports all recorded frames in memory to a CSV file.
   * @param {Function} translateFn
   */
  exportCsv(translateFn) {
    if (this.frames.length === 0) {
      alert(translateFn('alert_no_frames_export'));
      return;
    }

    const rows = ['Index,Horodatage,Tracker,Latitude,Longitude,Altitude,Batterie,CRC,ChargeUtileHex'];
    this.frames.forEach((f) => {
      rows.push(`${f.index},${f.ts},${f.tracker},${f.lat},${f.lon},${f.alt},${f.bat},${f.crcOk ? 'OK' : 'KO'},${f.payload}`);
    });

    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const dateStr = new Date().toISOString().slice(0, 10);
    const timeStr = new Date().toTimeString().slice(0, 8).replace(/:/g, '-');

    link.setAttribute('href', url);
    link.setAttribute('download', `wasp_tx_telemetry_${dateStr}_${timeStr}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  /**
   * @private
   */
  createRow(record) {
    const tr = document.createElement('tr');

    const tdIdx = this.createCell('cell-mono', String(record.index));
    const tdTs = this.createCell('cell-mono', record.ts);
    const tdTracker = this.createCell('cell-cyan', record.tracker);
    const tdLat = this.createCell('cell-mono', record.lat);
    const tdLon = this.createCell('cell-mono', record.lon);
    const tdAlt = this.createCell('cell-mono', record.alt);
    const tdBat = this.createCell('cell-mono', record.bat);

    const tdCrc = document.createElement('td');
    const crcSpan = document.createElement('span');
    crcSpan.className = record.crcOk ? 'cell-crc-ok' : 'cell-crc-err';
    crcSpan.textContent = record.crcOk ? 'OK' : 'KO';
    tdCrc.appendChild(crcSpan);

    const tdPayload = this.createCell('cell-payload', record.payload);
    tdPayload.title = record.payload;

    tr.append(tdIdx, tdTs, tdTracker, tdLat, tdLon, tdAlt, tdBat, tdCrc, tdPayload);
    return tr;
  }

  /**
   * @private
   */
  createCell(className, text) {
    const td = document.createElement('td');
    if (className) td.className = className;
    td.textContent = text;
    return td;
  }
}
