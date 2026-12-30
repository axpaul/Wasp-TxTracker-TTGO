/**
 * @file FrameDecoder.js
 * @brief Pure binary NectarMC/WASP protocol decoder, CRC16-CCITT, and stream parser.
 * Zero DOM dependencies for reusability and unit testing.
 */

const MISSION_TYPES = [
  { prefix: 'FX', labelKey: 'mission_rocket' },
  { prefix: 'MF', labelKey: 'mission_minirocket' },
  { prefix: 'BALLOON', labelKey: 'mission_balloon' },
  { prefix: 'OTHER', labelKey: 'mission_other' }
];

/**
 * Formats bytes into an uppercase hexadecimal string.
 * @param {Uint8Array|number[]} bytes
 * @param {string} [separator='']
 * @returns {string}
 */
export function bytesToHex(bytes, separator = '') {
  return Array.from(bytes)
    .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
    .join(separator);
}

/**
 * Computes CRC16-CCITT (polynomial 0x1021, initial value 0xFFFF).
 * @param {Uint8Array|number[]} data
 * @param {number} [length=data.length]
 * @returns {number}
 */
export function calculateCRC16(data, length = data.length) {
  let crc = 0xFFFF;
  for (let i = 0; i < length; i++) {
    crc ^= data[i] << 8;
    for (let j = 0; j < 8; j++) {
      crc = (crc & 0x8000) ? (((crc << 1) ^ 0x1021) & 0xFFFF) : ((crc << 1) & 0xFFFF);
    }
  }
  return crc;
}

/**
 * Decodes a single aligned NectarMC binary frame.
 * @param {Uint8Array|number[]} frame
 * @param {Object} [options]
 * @param {'gs_flag'|'1.3.1'|'auto'} [options.mode='gs_flag']
 * @param {boolean} [options.isStationFrame=true] Used in 'auto' mode.
 * @param {boolean} [options.hasRssi=false] Used in 'auto' mode.
 * @param {boolean} [options.hasSnr=false] Used in 'auto' mode.
 * @param {boolean} [options.hasTimestamp=false] Used in 'auto' mode.
 * @param {boolean} [options.throwOnCrcError=true]
 * @returns {Object}
 */
export function decodeNectarFrame(frame, options = {}) {
  const {
    mode = 'gs_flag',
    isStationFrame = true,
    hasRssi = false,
    hasSnr = false,
    hasTimestamp = false,
    throwOnCrcError = true
  } = options;

  let payloadOffset = 4;
  let payloadSize = 0;
  let epoch = 0;
  let rssi = 0;
  let snr = 0;
  let crcOffset = 0;

  if (mode === 'gs_flag') {
    const gsFlag = frame[3];
    payloadOffset = 5;
    payloadSize = frame[4];
    let footerOffset = payloadOffset + payloadSize;

    if (gsFlag & 0x01) {
      const rawRssi = frame[footerOffset++];
      rssi = rawRssi >= 128 ? rawRssi - 256 : rawRssi;
    }
    if (gsFlag & 0x02) {
      const rawSnr = frame[footerOffset++];
      const signedSnr = rawSnr >= 128 ? rawSnr - 256 : rawSnr;
      snr = signedSnr / 4.0;
    }
    if (gsFlag & 0x3C) {
      epoch =
        ((frame[footerOffset + 3] << 24) >>> 0) +
        (frame[footerOffset + 2] << 16) +
        (frame[footerOffset + 1] << 8) +
        frame[footerOffset];
      footerOffset += 4;
    }
    crcOffset = footerOffset;
  } else if (mode === '1.3.1') {
    payloadOffset = 4;
    payloadSize = frame[3];
    crcOffset = payloadOffset + payloadSize;
  } else {
    // 'auto' mode (supports station frames with gsFlag as well as direct/legacy TX frames)
    payloadOffset = isStationFrame ? 5 : 4;
    payloadSize = isStationFrame ? frame[4] : frame[3];
    let footerOffset = payloadOffset + payloadSize;

    if (hasRssi) {
      const rawRssi = frame[footerOffset++];
      rssi = rawRssi >= 128 ? rawRssi - 256 : rawRssi;
    }
    if (hasSnr) {
      const rawSnr = frame[footerOffset++];
      const signedSnr = rawSnr >= 128 ? rawSnr - 256 : rawSnr;
      snr = isStationFrame ? signedSnr / 4.0 : signedSnr;
    }
    if (hasTimestamp) {
      epoch =
        ((frame[footerOffset + 3] << 24) >>> 0) +
        (frame[footerOffset + 2] << 16) +
        (frame[footerOffset + 1] << 8) +
        frame[footerOffset];
      footerOffset += 4;
    }
    crcOffset = footerOffset;
  }

  const receivedCrc = (frame[crcOffset + 1] << 8) | frame[crcOffset];
  const calculatedCrc = calculateCRC16(frame, crcOffset);
  const crcValid = receivedCrc === calculatedCrc;

  if (!crcValid && throwOnCrcError) {
    const recHex = `0x${receivedCrc.toString(16).toUpperCase().padStart(4, '0')}`;
    const calcHex = `0x${calculatedCrc.toString(16).toUpperCase().padStart(4, '0')}`;
    throw new Error(`CRC check failed. Received: ${recHex}, Calculated: ${calcHex}`);
  }

  const idMission = (frame[2] << 8) | frame[1];
  const ssid = idMission >> 6;
  const apid = idMission & 0x3F;
  const ssidType = (ssid >> 8) & 0x03;
  const ssidNum = ssid & 0xFF;

  const missionMeta = MISSION_TYPES[ssidType] || MISSION_TYPES[3];
  const payload = frame.slice(payloadOffset, payloadOffset + payloadSize);

  return {
    header: {
      idMission,
      ssid,
      apid,
      ssidType,
      ssidNum,
      trackerName: `${missionMeta.prefix}${ssidNum}`,
      trackerDashName: `${missionMeta.prefix}-${ssidNum}`,
      missionTypeLabelKey: missionMeta.labelKey
    },
    payload,
    metrics: {
      rssi,
      snr,
      timestamp: epoch
    },
    crc: {
      received: receivedCrc,
      calculated: calculatedCrc,
      valid: crcValid
    }
  };
}

/**
 * Decodes a 29-byte (or legacy 32-byte) WASP telemetry payload.
 * @param {Uint8Array|number[]} payload
 * @param {Object} [options]
 * @param {boolean} [options.strictValidation=true]
 * @param {boolean} [options.allow32ByteHeader=false]
 * @returns {Object}
 */
export function decodeWaspPayload(payload, { strictValidation = true, allow32ByteHeader = false } = {}) {
  const is32Byte = allow32ByteHeader && payload.length === 32;
  if (payload.length !== 29 && !is32Byte) {
    throw new Error(`Taille WASP invalide (${payload.length} octets)`);
  }

  const offset = is32Byte ? 3 : 0;
  const bytes = new Uint8Array(29);
  for (let i = 0; i < 29; i++) {
    bytes[i] = payload[offset + i];
  }

  const view = new DataView(bytes.buffer);
  const utc = view.getUint32(0, true);
  const lat = view.getFloat32(4, true);
  const lon = view.getFloat32(8, true);
  const alt = view.getFloat32(12, true);
  const spd = view.getFloat32(16, true);
  const cog = view.getFloat32(20, true);
  const vbat = view.getUint16(24, true) / 1000.0;
  const temp = view.getInt16(26, true) / 100.0;
  const status = view.getUint8(28);

  const gpsFix = (status & 0x80) !== 0;
  const mode = (status >> 5) & 0x01;
  const numSats = status & 0x1F;

  if (strictValidation) {
    const validFloats = [lat, lon, alt, spd, cog].every((v) => Number.isFinite(v));
    if (
      !validFloats ||
      Math.abs(lat) > 90 ||
      Math.abs(lon) > 180 ||
      numSats > 32 ||
      vbat > 15.0 ||
      Math.abs(temp) > 100
    ) {
      throw new Error('Contrôle de cohérence WASP échoué (valeurs physiques aberrantes)');
    }
  }

  return { utc, lat, lon, alt, spd, cog, vbat, temp, gpsFix, mode, numSats };
}

/**
 * Stateful byte-stream parser separating 0xEB NectarMC binary frames from AT/debug text lines.
 */
export class FrameStreamParser extends EventTarget {
  /**
   * @param {Object} [options]
   * @param {'gs_flag'|'1.3.1'|'auto'} [options.mode='gs_flag']
   * @param {boolean} [options.throwOnCrcError=true]
   */
  constructor({ mode = 'gs_flag', throwOnCrcError = true } = {}) {
    super();
    this.mode = mode;
    this.throwOnCrcError = throwOnCrcError;
    this.rxBuffer = [];
    this.textDecoder = new TextDecoder();
  }

  /**
   * Updates the framing mode.
   * @param {'gs_flag'|'1.3.1'|'auto'} mode
   */
  setMode(mode) {
    this.mode = mode;
  }

  /**
   * Clears any buffered partial bytes.
   */
  reset() {
    this.rxBuffer = [];
  }

  /**
   * Pushes incoming serial bytes into the stream buffer and dispatches parsed frames/lines.
   * @param {Uint8Array} chunk
   */
  pushBytes(chunk) {
    for (let i = 0; i < chunk.length; i++) {
      this.rxBuffer.push(chunk[i]);
    }

    if (this.rxBuffer.length > 4096) {
      this.rxBuffer = this.rxBuffer.slice(this.rxBuffer.length - 1024);
    }

    while (this.rxBuffer.length > 0) {
      if (this.rxBuffer[0] === 0xEB) {
        const result = this.mode === 'auto' ? this.tryConsumeAutoFrame() : this.tryConsumeFixedFrame();
        if (result === 'wait') break;
      } else {
        const consumed = this.tryConsumeTextLine();
        if (!consumed) break;
      }
    }
  }

  /**
   * @private
   * @returns {'consumed'|'wait'}
   */
  tryConsumeFixedFrame() {
    let totalFrameSize = 0;

    if (this.mode === 'gs_flag') {
      if (this.rxBuffer.length < 5) return 'wait';
      const gsFlag = this.rxBuffer[3];
      const payloadSize = this.rxBuffer[4];
      const hasRssi = (gsFlag & 0x01) ? 1 : 0;
      const hasSnr = (gsFlag & 0x02) ? 1 : 0;
      const hasTimestamp = (gsFlag & 0x3C) ? 4 : 0;
      totalFrameSize = 5 + payloadSize + hasRssi + hasSnr + hasTimestamp + 2;
    } else {
      if (this.rxBuffer.length < 4) return 'wait';
      const payloadSize = this.rxBuffer[3];
      totalFrameSize = 4 + payloadSize + 2 + 1;
    }

    if (this.rxBuffer.length < totalFrameSize) return 'wait';

    this.emitFrame(totalFrameSize, { mode: this.mode });

    return 'consumed';
  }

  /**
   * @private
   * @returns {'consumed'|'wait'}
   */
  tryConsumeAutoFrame() {
    if (this.rxBuffer.length < 4) return 'wait';

    const byte3 = this.rxBuffer[3];
    const isStationFrame = byte3 <= 4;
    let frameLength = 0;
    let hasRssi = false;
    let hasSnr = false;
    let hasTimestamp = false;

    if (isStationFrame) {
      if (this.rxBuffer.length < 5) return 'wait';
      const gsFlag = byte3;
      const payloadSize = this.rxBuffer[4];
      hasRssi = (gsFlag & 0x01) !== 0;
      hasSnr = (gsFlag & 0x02) !== 0;
      hasTimestamp = (gsFlag & 0x3C) !== 0;
      frameLength = 5 + payloadSize + (hasRssi ? 1 : 0) + (hasSnr ? 1 : 0) + (hasTimestamp ? 4 : 0) + 2;
      if (this.rxBuffer.length < frameLength) return 'wait';
    } else {
      const payloadSize = byte3;
      const stdFrameLength = 4 + payloadSize + 2;
      const legacyFrameLength = 4 + payloadSize + 2 + 2 + 1;

      if (this.rxBuffer.length >= stdFrameLength) {
        const candidate = this.rxBuffer.slice(0, stdFrameLength);
        const recCrc = (candidate[stdFrameLength - 1] << 8) | candidate[stdFrameLength - 2];
        const calcCrc = calculateCRC16(candidate, stdFrameLength - 2);
        if (recCrc === calcCrc) {
          frameLength = stdFrameLength;
        }
      }

      if (frameLength === 0 && this.rxBuffer.length >= legacyFrameLength) {
        if (this.rxBuffer[legacyFrameLength - 1] === 0x0A) {
          frameLength = legacyFrameLength;
          hasRssi = true;
          hasSnr = true;
        }
      }

      if (frameLength === 0) {
        const maxExpected = Math.max(stdFrameLength, legacyFrameLength);
        if (this.rxBuffer.length < maxExpected) return 'wait';
        // Invalid 0xEB byte, resynchronize on next byte
        this.rxBuffer.shift();
        return 'consumed';
      }
    }

    this.emitFrame(frameLength, { mode: 'auto', isStationFrame, hasRssi, hasSnr, hasTimestamp });
    if (this.rxBuffer.length > 0 && this.rxBuffer[0] === 0x0A) {
      this.rxBuffer.shift();
    }

    return 'consumed';
  }

  /**
   * Decodes the candidate frame at the head of the buffer, reports it and consumes it.
   * When the CRC is wrong the announced length cannot be trusted either (a stray 0xEB looks like a
   * header), so only the bytes up to the next 0xEB are dropped: a valid frame may start there.
   * @private
   * @param {number} length
   * @param {Object} options Options for decodeNectarFrame.
   */
  emitFrame(length, options) {
    const frameBytes = this.rxBuffer.slice(0, length);
    const decoded = decodeNectarFrame(frameBytes, { ...options, throwOnCrcError: false });
    const nextMagic = decoded.crc.valid ? -1 : frameBytes.indexOf(0xEB, 1);
    this.rxBuffer = this.rxBuffer.slice(nextMagic === -1 ? length : nextMagic);

    if (decoded.crc.valid || !this.throwOnCrcError) {
      this.dispatchEvent(new CustomEvent('frame', { detail: decoded }));
      return;
    }
    const hex = (crc) => `0x${crc.toString(16).toUpperCase().padStart(4, '0')}`;
    const message = `CRC check failed. Received: ${hex(decoded.crc.received)}, Calculated: ${hex(decoded.crc.calculated)}`;
    this.dispatchEvent(new CustomEvent('crc-error', { detail: { message } }));
  }

  /**
   * @private
   * @returns {boolean}
   */
  tryConsumeTextLine() {
    const lfIndex = this.rxBuffer.indexOf(10);
    const crIndex = this.rxBuffer.indexOf(13);

    let splitIndex = -1;
    if (lfIndex !== -1 && crIndex !== -1) {
      splitIndex = Math.min(lfIndex, crIndex);
    } else {
      splitIndex = lfIndex !== -1 ? lfIndex : crIndex;
    }

    // Text never contains 0xEB: a frame starting before the end of line must not be swallowed.
    const magicIndex = this.rxBuffer.indexOf(0xEB);
    if (magicIndex !== -1 && (splitIndex === -1 || magicIndex < splitIndex)) {
      this.emitLine(this.rxBuffer.slice(0, magicIndex));
      this.rxBuffer = this.rxBuffer.slice(magicIndex);
      return true;
    }

    if (splitIndex === -1) {
      if (this.rxBuffer.length > 1024) {
        this.rxBuffer = [];
      }
      return false;
    }

    const lineBytes = this.rxBuffer.slice(0, splitIndex);
    let skipBytes = splitIndex + 1;
    if (this.rxBuffer[splitIndex] === 13 && this.rxBuffer[splitIndex + 1] === 10) {
      skipBytes = splitIndex + 2;
    }
    this.rxBuffer = this.rxBuffer.slice(skipBytes);

    this.emitLine(lineBytes);

    return true;
  }

  /**
   * @private
   * @param {number[]} bytes
   */
  emitLine(bytes) {
    const lineText = this.textDecoder.decode(new Uint8Array(bytes)).trim();
    if (lineText.length > 0) {
      this.dispatchEvent(new CustomEvent('line', { detail: lineText }));
    }
  }
}
