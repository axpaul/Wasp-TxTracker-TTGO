/**
 * @file WaspTxApp.js
 * @brief Main orchestrator for the Wasp-TX transmitter web console.
 */

import { I18nManager } from '../core/I18nManager.js';
import { SerialPortManager } from '../core/SerialPortManager.js';
import { FrameStreamParser, bytesToHex, decodeWaspPayload } from '../core/FrameDecoder.js';
import { EspFlasher } from '../core/EspFlasher.js';
import { FirmwarePicker } from '../core/FirmwareCatalog.js';
import { TerminalView } from '../core/TerminalView.js';
import { MapView } from '../core/MapView.js';
import { StorageManager } from '../core/StorageManager.js';

import { translations } from './translations.js';
import { WaspLiveView } from './WaspLiveView.js';
import { TelemetryTableView } from './TelemetryTableView.js';

// Same key as the station console: both sites share one origin, so the chosen theme follows the user.
const THEME_KEY = 'nectar_theme';

const AT_COMMANDS_HELP = [
  { cmd: 'AT', descKey: 'at_desc_at' },
  { cmd: 'AT+HELP', descKey: 'at_desc_help' },
  { cmd: 'AT+INFO', descKey: 'at_desc_info' },
  { cmd: 'AT+CFG', descKey: 'at_desc_cfg' },
  { cmd: 'AT+ID?', descKey: 'at_desc_id_get' },
  { cmd: 'AT+TYPE?', descKey: 'at_desc_type_get' },
  { cmd: 'AT+INTERVAL?', descKey: 'at_desc_interval_get' },
  { cmd: 'AT+FREQ?', descKey: 'at_desc_freq_get' },
  { cmd: 'AT+SF?', descKey: 'at_desc_sf_get' },
  { cmd: 'AT+BW?', descKey: 'at_desc_bw_get' },
  { cmd: 'AT+POWER?', descKey: 'at_desc_power_get' },
  { cmd: 'AT+CRC?', descKey: 'at_desc_crc_get' },
  { cmd: 'AT+DEBUG=1', descKey: 'at_desc_debug_on' },
  { cmd: 'AT+DEBUG=0', descKey: 'at_desc_debug_off' },
  { cmd: 'AT+BINUSB=1', descKey: 'at_desc_binusb_on' },
  { cmd: 'AT+BINUSB=0', descKey: 'at_desc_binusb_off' },
  { cmd: 'AT+SAVE', descKey: 'at_desc_save' },
  { cmd: 'AT+RESET', descKey: 'at_desc_reset' }
];

class WaspTxApp {
  constructor() {
    this.i18n = new I18nManager({ translations, storageKey: 'wasp_lang' });
    this.storage = new StorageManager();
    this.serial = new SerialPortManager();
    this.parser = new FrameStreamParser({ mode: 'auto', throwOnCrcError: false });
    this.flasher = new EspFlasher();
    this.map = new MapView('map', { defaultCenter: [46.603354, 1.888334], defaultZoom: 5, maxPoints: 50 });

    this.liveView = null;
    this.tableView = null;
    this.terminal = null;
    this.firmwarePicker = null;
    this.currentPortName = '';
    this.crcErrorsCount = 0;
    this.theme = 'light';
    this.dom = {};
  }

  /**
   * Initializes views, core modules, event bindings, and localization.
   */
  init() {
    this.cacheDom();
    this.setTheme(this.storage.getString(THEME_KEY, 'light'), false);
    this.map.init();

    this.liveView = new WaspLiveView();
    this.tableView = new TelemetryTableView();
    this.terminal = new TerminalView({
      logsEl: this.dom.terminalLogs,
      formEl: this.dom.terminalForm,
      inputEl: this.dom.terminalInput,
      sendBtn: this.dom.btnSend,
      clearBtn: this.dom.btnClearTerminal,
      helperListEl: this.dom.atHelperList,
      maxLines: 200,
      showTimestamps: false,
      onSend: (cmd) => this.sendAtCommand(cmd)
    });

    this.firmwarePicker = new FirmwarePicker({
      versionSelect: this.dom.flashVersionSelect,
      bandSelect: this.dom.flashBandSelect,
      boardSelect: this.dom.boardSelect,
      flashButton: this.dom.btnFlash,
      downloadLink: this.dom.linkFlashDownload,
      translate: (key, rep) => this.i18n.t(key, rep)
    });

    this.bindModuleEvents();
    this.bindDomEvents();

    this.i18n.init();
    this.updateConnectionUI(false);
    this.firmwarePicker.load();
    this.terminal.renderHelperCommands(AT_COMMANDS_HELP, (k) => this.i18n.t(k));
  }

  /**
   * Applies and optionally persists the UI theme.
   * @param {'light'|'dark'} theme
   * @param {boolean} [persist=true]
   */
  setTheme(theme, persist = true) {
    this.theme = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = this.theme;
    if (persist) {
      this.storage.setString(THEME_KEY, this.theme);
    }
    this.updateThemeButton();
  }

  /**
   * @private
   */
  updateThemeButton() {
    if (!this.dom.btnTheme) return;
    const isDark = this.theme === 'dark';
    this.dom.btnTheme.textContent = isDark
      ? this.i18n.t('theme_switch_light')
      : this.i18n.t('theme_switch_dark');
    this.dom.btnTheme.setAttribute('aria-pressed', String(isDark));
  }

  /**
   * @private
   */
  cacheDom() {
    this.dom = {
      btnTheme: document.getElementById('btn-theme'),
      statusBarLink: document.getElementById('statusbar-link'),
      statusBarMeta: document.getElementById('statusbar-meta'),
      btnConnect: document.getElementById('btn-connect'),
      btnDisconnect: document.getElementById('btn-disconnect'),
      connBadge: document.getElementById('conn-badge'),
      lblPortName: document.getElementById('lbl-port-name'),
      selectBaudrate: document.getElementById('baudrate'),

      inputFreq: document.getElementById('input-freq'),
      selectSf: document.getElementById('select-sf'),
      selectBw: document.getElementById('select-bw'),
      selectPower: document.getElementById('select-power'),
      selectCrc: document.getElementById('select-crc'),
      btnReadCfg: document.getElementById('btn-read-cfg'),
      btnWriteCfg: document.getElementById('btn-write-cfg'),
      btnSaveCfg: document.getElementById('btn-save-cfg'),
      btnResetCfg: document.getElementById('btn-reset-cfg'),
      btnPreset868: document.getElementById('btn-preset-868'),
      btnPreset433: document.getElementById('btn-preset-433'),

      inputTrackerId: document.getElementById('input-tracker-id'),
      selectTrackerType: document.getElementById('select-tracker-type'),
      inputApid: document.getElementById('input-apid'),
      inputInterval: document.getElementById('input-interval'),
      btnReadTracker: document.getElementById('btn-read-tracker'),
      btnWriteTracker: document.getElementById('btn-write-tracker'),

      chkAutoCenter: document.getElementById('chk-auto-center'),
      btnExportTelemetry: document.getElementById('btn-export-telemetry'),
      btnClearTelemetry: document.getElementById('btn-clear-telemetry'),

      terminalLogs: document.getElementById('terminal-logs'),
      terminalForm: document.getElementById('terminal-form'),
      terminalInput: document.getElementById('terminal-input'),
      btnSend: document.getElementById('btn-send'),
      btnClearTerminal: document.getElementById('btn-clear-terminal'),
      atHelperList: document.getElementById('at-helper-list'),

      btnFlash: document.getElementById('btn-flash'),
      linkFlashDownload: document.getElementById('link-flash-download'),
      flashVersionSelect: document.getElementById('flash-version-select'),
      boardSelect: document.getElementById('board-select'),
      flashBandSelect: document.getElementById('flash-band-select'),
      flashProgressContainer: document.getElementById('flash-progress-container'),
      flashProgressBar: document.getElementById('flash-progress-bar'),
      lblFlashStatus: document.getElementById('lbl-flash-status'),
      lblFlashPercent: document.getElementById('lbl-flash-percent')
    };
  }

  /**
   * @private
   */
  bindModuleEvents() {
    this.serial.addEventListener('chunk', (e) => this.parser.pushBytes(e.detail));
    this.serial.addEventListener('tx-line', (e) => this.terminal.log(`> ${e.detail}`, 'cmd-in'));
    this.serial.addEventListener('log', (e) => this.terminal.log(e.detail.message, e.detail.type));
    this.serial.addEventListener('connection-changed', (e) => {
      this.updateConnectionUI(e.detail.connected, e.detail.name);
    });
    this.serial.addEventListener('physical-disconnect', () => {
      this.terminal.log(this.i18n.t('log_physical_disconnect'), 'sys-err');
    });

    this.parser.addEventListener('frame', (e) => this.onFrameReceived(e.detail));
    this.parser.addEventListener('line', (e) => this.onLineReceived(e.detail));
    this.parser.addEventListener('crc-error', (e) => {
      this.terminal.log(`[ERREUR DECODAGE] ${e.detail.message}`, 'sys-err');
    });

    window.addEventListener('lang-changed', () => {
      this.updateThemeButton();
      this.firmwarePicker.render();
      this.updateConnectionUI(this.serial.isConnected, this.currentPortName);
      this.terminal.renderHelperCommands(AT_COMMANDS_HELP, (k) => this.i18n.t(k));
    });
  }

  /**
   * @private
   */
  bindDomEvents() {
    this.dom.btnTheme?.addEventListener('click', () => this.setTheme(this.theme === 'dark' ? 'light' : 'dark'));
    this.dom.btnConnect?.addEventListener('click', () => this.handleConnect());
    this.dom.btnDisconnect?.addEventListener('click', () => this.serial.disconnect());

    this.dom.btnReadCfg?.addEventListener('click', () => {
      ['AT+FREQ?', 'AT+SF?', 'AT+BW?', 'AT+POWER?', 'AT+CRC?'].forEach((cmd) => this.sendAtCommand(cmd, 80));
    });
    this.dom.btnWriteCfg?.addEventListener('click', () => this.handleWriteRadioConfig());
    this.dom.btnSaveCfg?.addEventListener('click', () => this.sendAtCommand('AT+SAVE'));
    this.dom.btnResetCfg?.addEventListener('click', () => {
      if (confirm(this.i18n.t('confirm_factory_reset'))) {
        this.sendAtCommand('AT+RESET');
      }
    });

    this.dom.btnPreset868?.addEventListener('click', () => this.applyRadioPreset(869.525));
    this.dom.btnPreset433?.addEventListener('click', () => this.applyRadioPreset(433.0));

    this.dom.btnReadTracker?.addEventListener('click', () => {
      ['AT+ID?', 'AT+TYPE?', 'AT+APID?', 'AT+INTERVAL?'].forEach((cmd) => this.sendAtCommand(cmd, 80));
    });
    this.dom.btnWriteTracker?.addEventListener('click', () => this.handleWriteTrackerConfig());

    this.dom.btnExportTelemetry?.addEventListener('click', () => {
      this.tableView.exportCsv((k, r) => this.i18n.t(k, r));
    });
    this.dom.btnClearTelemetry?.addEventListener('click', () => this.handleClearTelemetry());

    this.dom.btnFlash?.addEventListener('click', () => this.handleFlashFirmware());
  }

  /**
   * @private
   */
  sendAtCommand(command, delayMs = 0) {
    return this.serial.sendLine(command, { lineEnding: '\r\n', delayMs });
  }

  /**
   * @private
   */
  async handleConnect() {
    if (!this.serial.isSupported()) {
      alert(this.i18n.t('alert_browser_unsupported'));
      return;
    }

    const baud = this.dom.selectBaudrate ? parseInt(this.dom.selectBaudrate.value, 10) : 115200;
    this.parser.reset();

    try {
      await this.serial.connect(baud, this.i18n.getLang());
      this.terminal.log('--- Connexion Série Établie ---', 'sys-out');
    } catch (err) {
      if (err.message !== 'unsupported') {
        alert(`Erreur lors de la connexion au port série : ${err.message}`);
      }
    }
  }

  /**
   * @private
   */
  handleWriteRadioConfig() {
    const freq = this.dom.inputFreq?.value;
    const sf = this.dom.selectSf?.value;
    const bw = this.dom.selectBw?.value;
    const power = this.dom.selectPower?.value;
    const crc = this.dom.selectCrc?.value;

    if (freq) this.sendAtCommand(`AT+FREQ=${freq}`, 80);
    if (sf) this.sendAtCommand(`AT+SF=${sf}`, 80);
    if (bw) this.sendAtCommand(`AT+BW=${bw}`, 80);
    if (power) this.sendAtCommand(`AT+POWER=${power}`, 80);
    if (crc) this.sendAtCommand(`AT+CRC=${crc}`, 80);
  }

  /**
   * @private
   */
  applyRadioPreset(freqVal) {
    if (this.dom.inputFreq) this.dom.inputFreq.value = freqVal.toFixed(3);
    if (this.dom.selectSf) this.dom.selectSf.value = '8';
    if (this.dom.selectBw) this.dom.selectBw.value = '250';
    if (this.dom.selectCrc) this.dom.selectCrc.value = '1';

    this.sendAtCommand(`AT+FREQ=${freqVal.toFixed(3)}`, 80);
    this.sendAtCommand('AT+SF=8', 80);
    this.sendAtCommand('AT+BW=250.0', 80);
    this.sendAtCommand('AT+CRC=1', 80);
  }

  /**
   * @private
   */
  handleWriteTrackerConfig() {
    const idVal = this.dom.inputTrackerId?.value;
    const typeVal = this.dom.selectTrackerType?.value;
    const apidVal = this.dom.inputApid?.value;
    const intervalVal = this.dom.inputInterval?.value;

    if (idVal !== undefined && idVal !== '') this.sendAtCommand(`AT+ID=${idVal}`, 80);
    if (typeVal !== undefined && typeVal !== '') this.sendAtCommand(`AT+TYPE=${typeVal}`, 80);
    if (apidVal !== undefined && apidVal !== '') this.sendAtCommand(`AT+APID=${apidVal}`, 80);
    if (intervalVal !== undefined && intervalVal !== '') this.sendAtCommand(`AT+INTERVAL=${intervalVal}`, 80);
  }

  /**
   * @private
   */
  handleClearTelemetry() {
    if (this.tableView.frames.length > 0 && !confirm(this.i18n.t('confirm_clear_telemetry'))) {
      return;
    }
    this.tableView.clear();
    this.liveView.reset();
    this.map.clear();
    this.crcErrorsCount = 0;
    this.updateStatusBar();
  }

  /**
   * @private
   */
  async handleFlashFirmware() {
    if (this.serial.isConnected) {
      alert(this.i18n.t('alert_monitor_active_disconnect'));
      return;
    }

    const selection = this.firmwarePicker.getSelection();
    if (!selection) return;

    this.firmwarePicker.setBusy(true);
    this.dom.flashProgressContainer?.classList.remove('hidden');
    if (this.dom.lblFlashStatus) this.dom.lblFlashStatus.textContent = this.i18n.t('flash_status_connecting');
    if (this.dom.lblFlashPercent) this.dom.lblFlashPercent.textContent = '0%';
    if (this.dom.flashProgressBar) this.dom.flashProgressBar.style.width = '0%';

    try {
      await this.flasher.flashFiles(selection.segments, {
        cacheBust: false,
        onProgress: (percent, statusKey, extra) => {
          if (this.dom.lblFlashPercent) this.dom.lblFlashPercent.textContent = `${percent}%`;
          if (this.dom.flashProgressBar) this.dom.flashProgressBar.style.width = `${percent}%`;
          if (this.dom.lblFlashStatus) {
            this.dom.lblFlashStatus.textContent = extra
              ? this.i18n.t(statusKey, { chip: extra })
              : this.i18n.t(statusKey);
          }
        },
        onLog: (msg, type) => this.terminal.log(msg, type),
        onCleanTerminal: () => this.terminal.clear()
      });
    } catch (err) {
      if (this.dom.lblFlashStatus) this.dom.lblFlashStatus.textContent = this.i18n.t('flash_status_failed');
      console.error('Flash failure:', err);
    } finally {
      this.firmwarePicker.setBusy(false);
    }
  }

  /**
   * @private
   */
  onFrameReceived(decoded) {
    const { trackerDashName, apid } = decoded.header;
    const { timestamp: epoch } = decoded.metrics;
    const payload = decoded.payload;
    const crcOk = decoded.crc.valid;
    const payloadHex = bytesToHex(payload, ' ');
    const tsEpoch = epoch || Math.floor(Date.now() / 1000);

    let latVal = 'N/A';
    let lonVal = 'N/A';
    let altVal = 'N/A';
    let batVal = 'N/A';

    if (!crcOk) {
      this.crcErrorsCount++;
      const recHex = `0x${decoded.crc.received.toString(16).toUpperCase().padStart(4, '0')}`;
      const calcHex = `0x${decoded.crc.calculated.toString(16).toUpperCase().padStart(4, '0')}`;
      this.terminal.log(`[ERREUR CRC] Trame ${trackerDashName} rejetée (${recHex} != ${calcHex})`, 'sys-err');
    } else if (payload.length === 29 || payload.length === 32) {
      try {
        const waspData = decodeWaspPayload(payload, { strictValidation: true, allow32ByteHeader: true });
        latVal = waspData.lat.toFixed(6);
        lonVal = waspData.lon.toFixed(6);
        altVal = `${waspData.alt.toFixed(1)} m`;
        batVal = `${waspData.vbat.toFixed(2)} V`;

        const lang = this.i18n.getLang();
        this.liveView.updateFromDecoded(waspData, lang);

        const activeUtc = waspData.utc || tsEpoch;
        this.map.updateTrackerPosition(
          trackerDashName,
          { ...waspData, utc: activeUtc, apid },
          { autoCenter: this.dom.chkAutoCenter?.checked ?? true, lang }
        );
      } catch (err) {
        this.terminal.log(`⚠️ [WASP] Erreur décodage (${trackerDashName}) : ${err.message}`, 'sys-err');
      }
    }

    this.tableView.appendFrame({
      ts: new Date(tsEpoch * 1000).toISOString().replace('T', ' ').substring(0, 19),
      tracker: trackerDashName,
      lat: latVal,
      lon: lonVal,
      alt: altVal,
      bat: batVal,
      crcOk,
      payload: payloadHex
    });
    this.updateStatusBar();
  }

  /**
   * Updates the NECTAR-MC style bottom status bar.
   * @private
   */
  updateStatusBar() {
    if (this.dom.statusBarLink) {
      this.dom.statusBarLink.textContent = this.serial.isConnected
        ? `${this.i18n.t('conn_connected')} · ${this.currentPortName}`
        : this.i18n.t('conn_disconnected');
    }
    if (this.dom.statusBarMeta) {
      this.dom.statusBarMeta.textContent = `RX ${this.tableView.frameIndex} · CRC KO ${this.crcErrorsCount}`;
    }
  }

  /**
   * @private
   */
  onLineReceived(line) {
    if (line.startsWith('[TX]')) {
      this.terminal.log(line, 'cmd-out');
      this.parseTextTelemetry(line);
      return;
    }

    this.terminal.log(line, 'cmd-out');
    this.parseAtFeedback(line);
  }

  /**
   * @private
   */
  parseAtFeedback(line) {
    try {
      if (line.startsWith('+FREQ:') && this.dom.inputFreq) {
        this.dom.inputFreq.value = String(parseFloat(line.split(':')[1].trim()));
      } else if (line.startsWith('+SF:') && this.dom.selectSf) {
        this.dom.selectSf.value = String(parseInt(line.split(':')[1].trim(), 10));
      } else if (line.startsWith('+BW:') && this.dom.selectBw) {
        this.dom.selectBw.value = String(parseFloat(line.split(':')[1].trim()));
      } else if (line.startsWith('+POWER:') && this.dom.selectPower) {
        this.dom.selectPower.value = String(parseInt(line.split(':')[1].trim(), 10));
      } else if (line.startsWith('+CRC:') && this.dom.selectCrc) {
        const crcParts = line.split(':')[1].trim().split(',');
        this.dom.selectCrc.value = crcParts[0].trim();
      } else if (line.startsWith('+ID:') && this.dom.inputTrackerId) {
        this.dom.inputTrackerId.value = String(parseInt(line.split(':')[1].trim(), 10));
      } else if (line.startsWith('+TYPE:') && this.dom.selectTrackerType) {
        this.dom.selectTrackerType.value = String(parseInt(line.split(':')[1].trim(), 10));
      } else if (line.startsWith('+INTERVAL:') && this.dom.inputInterval) {
        this.dom.inputInterval.value = String(parseInt(line.split(':')[1].trim(), 10));
      } else if (line.startsWith('+APID:') && this.dom.inputApid) {
        this.dom.inputApid.value = String(parseInt(line.split(':')[1].trim(), 10));
      }
    } catch (err) {
      console.error('Failed to parse AT response feedback:', err);
    }
  }

  /**
   * @private
   */
  parseTextTelemetry(line) {
    try {
      const parts = line.split('|').map((p) => p.trim());
      const parsed = { pos: '', alt: '', spd: '', sat: '', temp: '', bat: '' };

      parts.forEach((part) => {
        if (part.startsWith('POS:')) parsed.pos = part.split('POS:')[1];
        if (part.startsWith('ALT:')) parsed.alt = part.split(':')[1].replace('m', '');
        if (part.startsWith('SPD:')) parsed.spd = part.split(':')[1].replace('km/h', '');
        if (part.startsWith('T:')) parsed.temp = part.split(':')[1].replace('°C', '');
        if (part.startsWith('SAT:')) parsed.sat = part.split(':')[1];
        if (part.startsWith('BAT:')) parsed.bat = part.split(':')[1].replace('mV', '');
      });

      this.liveView.updateFromTextLine(parsed);

      if (parsed.pos) {
        const coords = parsed.pos.split(',');
        if (coords.length === 2) {
          this.map.updateTrackerPosition(
            'WASP-TX',
            {
              lat: parseFloat(coords[0]),
              lon: parseFloat(coords[1]),
              alt: parseFloat(parsed.alt || '0'),
              spd: parseFloat(parsed.spd || '0'),
              cog: 0,
              gpsFix: true,
              utc: Math.floor(Date.now() / 1000)
            },
            { autoCenter: this.dom.chkAutoCenter?.checked ?? true, lang: this.i18n.getLang() }
          );
        }
      }
    } catch (err) {
      console.error('Text telemetry parsing failed:', err);
    }
  }

  /**
   * @private
   */
  updateConnectionUI(connected, portName = '') {
    this.currentPortName = portName;

    if (this.dom.connBadge) {
      this.dom.connBadge.textContent = connected
        ? this.i18n.t('conn_connected')
        : this.i18n.t('conn_disconnected');
      this.dom.connBadge.className = connected ? 'status-pill status-pill--ok' : 'status-pill status-pill--off';
    }
    if (this.dom.lblPortName) {
      this.dom.lblPortName.textContent = connected
        ? `${this.i18n.t('conn_port_prefix')}${portName}`
        : this.i18n.t('conn_no_device');
    }

    if (this.dom.btnConnect) this.dom.btnConnect.disabled = connected;
    if (this.dom.btnDisconnect) this.dom.btnDisconnect.disabled = !connected;
    if (this.dom.selectBaudrate) this.dom.selectBaudrate.disabled = connected;

    const disabledState = !connected;
    document.querySelectorAll('.config-panel input, .config-panel select, .config-panel button').forEach((el) => {
      el.disabled = disabledState;
    });

    this.terminal.setEnabled(connected);
    this.updateStatusBar();
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const app = new WaspTxApp();
  app.init();
});
