/**
 * @file SerialPortManager.js
 * @brief Transport-only Web Serial manager with queued writes and USB chipset detection.
 */

const USB_CHIPSETS = {
  '0x10C4': {
    name: 'Silicon Labs CP210x (USB-to-UART Bridge)',
    pids: { '0xEA60': 'CP2102/CP2109' }
  },
  '0x1A86': {
    name: 'WCH CH340/CH341 (USB-to-Serial)',
    pids: { '0x7523': 'CH340' }
  },
  '0x0403': {
    name: 'FTDI USB Serial',
    pids: { '0x6001': 'FT232R' }
  },
  '0x067B': {
    name: 'Prolific PL2303',
    pids: { '0x2303': 'PL2303 TA' }
  },
  '0x2341': {
    name: 'Arduino',
    pids: {
      '0x0043': 'Uno R3',
      '0x0001': 'Uno',
      '0x0042': 'Mega 2560 R3'
    }
  },
  '0x303A': {
    name: 'Espressif USB-JTAG-Serial',
    pids: { '0x1001': 'ESP32-S3/C3 USB' }
  }
};

export class SerialPortManager extends EventTarget {
  constructor() {
    super();
    this.port = null;
    this.reader = null;
    this.isConnected = false;
    this.portName = '';
    this.readLoopPromise = null;
    this.writeQueue = Promise.resolve();
    this.onHardwareDisconnect = this.handleHardwareDisconnect.bind(this);
  }

  /**
   * Checks whether the browser supports the Web Serial API.
   * @returns {boolean}
   */
  isSupported() {
    return typeof navigator !== 'undefined' && 'serial' in navigator;
  }

  /**
   * Opens a serial port at the requested baud rate and starts the read loop.
   * @param {number} baudRate
   * @param {string} [lang='fr']
   * @returns {Promise<string>} Friendly port name.
   */
  async connect(baudRate, lang = 'fr') {
    if (!this.isSupported()) {
      throw new Error('unsupported');
    }

    try {
      this.port = await navigator.serial.requestPort();
      this.emitLog(`Ouverture du port série à ${baudRate} baud…`, 'sys-out');

      await this.port.open({ baudRate });
      this.isConnected = true;
      this.portName = this.getFriendlyPortName(this.port.getInfo(), lang);

      navigator.serial.addEventListener('disconnect', this.onHardwareDisconnect);

      this.dispatchEvent(new CustomEvent('connection-changed', {
        detail: { connected: true, name: this.portName }
      }));
      this.emitLog('Connexion établie avec succès.', 'sys-out');

      this.readLoopPromise = this.readLoop();
      return this.portName;
    } catch (err) {
      this.emitLog(`Erreur de connexion : ${err.message}`, 'sys-err');
      await this.disconnect();
      throw err;
    }
  }

  /**
   * Closes the active serial port and releases the reader lock safely.
   */
  async disconnect() {
    if (!this.isConnected && !this.port) return;
    this.isConnected = false;

    if (this.isSupported()) {
      navigator.serial.removeEventListener('disconnect', this.onHardwareDisconnect);
    }

    if (this.reader) {
      try {
        await this.reader.cancel();
      } catch (_) {
        // Ignore cancel errors during teardown
      }
    }

    if (this.readLoopPromise) {
      try {
        await this.readLoopPromise;
      } catch (_) {
        // Ignore read loop errors during teardown
      }
      this.readLoopPromise = null;
    }

    if (this.port) {
      try {
        await this.port.close();
      } catch (err) {
        console.error('Serial port close error:', err);
      }
      this.port = null;
    }

    this.portName = '';
    this.dispatchEvent(new CustomEvent('connection-changed', {
      detail: { connected: false, name: '' }
    }));
    this.emitLog('Liaison série déconnectée.', 'sys-out');
  }

  /**
   * Queues a text command for sequential writing, preventing WritableStream lock collisions.
   * @param {string} text
   * @param {Object} [options]
   * @param {string} [options.lineEnding='\n']
   * @param {number} [options.delayMs=0]
   */
  sendLine(text, { lineEnding = '\n', delayMs = 0 } = {}) {
    if (!this.port || !this.port.writable) {
      this.emitLog('Erreur : port série non prêt.', 'sys-err');
      return Promise.resolve();
    }

    this.writeQueue = this.writeQueue.then(async () => {
      if (!this.port || !this.port.writable) return;
      let writer = null;
      try {
        const data = new TextEncoder().encode(`${text}${lineEnding}`);
        writer = this.port.writable.getWriter();
        await writer.write(data);
        this.dispatchEvent(new CustomEvent('tx-line', { detail: text }));
      } catch (err) {
        this.emitLog(`Erreur d'envoi : ${err.message}`, 'sys-err');
        console.error('Serial sendLine error:', err);
      } finally {
        if (writer) {
          try {
            writer.releaseLock();
          } catch (_) {
            // Ignore lock release failure
          }
        }
      }

      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    });

    return this.writeQueue;
  }

  /**
   * Maps USB VID/PID identifiers to a human-readable serial chipset label.
   * @param {SerialPortInfo} portInfo
   * @param {string} [lang='fr']
   * @returns {string}
   */
  getFriendlyPortName(portInfo = {}, lang = 'fr') {
    const vid = portInfo.usbVendorId;
    const pid = portInfo.usbProductId;

    if (vid === undefined || pid === undefined) {
      return lang === 'en' ? 'Unknown Serial Device' : 'Appareil Série Inconnu';
    }

    const hexVid = `0x${vid.toString(16).toUpperCase().padStart(4, '0')}`;
    const hexPid = `0x${pid.toString(16).toUpperCase().padStart(4, '0')}`;
    const chipset = USB_CHIPSETS[hexVid];

    if (chipset) {
      const model = chipset.pids[hexPid] || '';
      return `${chipset.name}${model ? ` (${model})` : ''} [VID: ${hexVid}, PID: ${hexPid}]`;
    }

    return `USB Device [VID: ${hexVid}, PID: ${hexPid}]`;
  }

  /**
   * @private
   */
  handleHardwareDisconnect(event) {
    if (this.port && event.target === this.port) {
      this.dispatchEvent(new CustomEvent('physical-disconnect'));
      this.disconnect();
    }
  }

  /**
   * @private
   */
  async readLoop() {
    try {
      while (this.port && this.port.readable && this.isConnected) {
        this.reader = this.port.readable.getReader();
        try {
          while (this.isConnected) {
            const { value, done } = await this.reader.read();
            if (done) break;
            if (value && value.length > 0) {
              this.dispatchEvent(new CustomEvent('bytes-read', { detail: value.length }));
              this.dispatchEvent(new CustomEvent('chunk', { detail: value }));
            }
          }
        } catch (err) {
          if (this.isConnected) {
            this.emitLog(`Erreur de lecture : ${err.message}`, 'sys-err');
          }
          break;
        } finally {
          if (this.reader) {
            try {
              this.reader.releaseLock();
            } catch (_) {
              // Ignore release errors
            }
            this.reader = null;
          }
        }
      }
    } finally {
      if (this.isConnected) {
        setTimeout(() => this.disconnect(), 0);
      }
    }
  }

  /**
   * @private
   */
  emitLog(message, type = 'cmd-out') {
    this.dispatchEvent(new CustomEvent('log', { detail: { message, type } }));
  }
}
