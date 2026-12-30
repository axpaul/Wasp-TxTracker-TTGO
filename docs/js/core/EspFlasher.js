/**
 * @file EspFlasher.js
 * @brief Shared Web Serial ESP32 firmware flasher powered by esptool-js.
 */

import { ESPLoader, Transport } from 'https://cdn.jsdelivr.net/npm/esptool-js@0.6.0/+esm';

export class EspFlasher {
  /**
   * Flashes one or more firmware binary segments onto an ESP32 via Web Serial.
   * @param {Array<{url: string, address: number, sha256?: string}>} files
   * @param {Object} [options]
   * @param {number} [options.baudrate=115200]
   * @param {boolean} [options.cacheBust=true]
   * @param {Function} [options.onProgress] Callback `(percent, statusKey, extra)`.
   * @param {Function} [options.onLog] Callback `(message, type)`.
   * @param {Function} [options.onCleanTerminal] Callback invoked by esptool terminal.
   */
  async flashFiles(files, options = {}) {
    const {
      baudrate = 115200,
      cacheBust = true,
      onProgress,
      onLog,
      onCleanTerminal
    } = options;

    let transport = null;

    const customTerminal = {
      clean() {
        onCleanTerminal?.();
      },
      writeLine(data) {
        onLog?.(data, 'sys-out');
      },
      write(data) {
        onLog?.(data, 'sys-out');
      }
    };

    try {
      onLog?.('Sélection du port série pour le flash…', 'sys-out');
      const flashPort = await navigator.serial.requestPort();

      transport = new Transport(flashPort, true);
      const esploader = new ESPLoader({
        transport,
        terminal: customTerminal,
        baudrate
      });

      onProgress?.(0, 'flash_status_syncing');
      await esploader.main();

      onProgress?.(0, 'flash_status_chip', esploader.chipName);
      onLog?.(`Téléchargement des binaires (${files.length} segment(s))…`, 'sys-out');

      const downloaded = await Promise.all(
        files.map(async (segment) => {
          const url = cacheBust ? `${segment.url}?t=${Date.now()}` : segment.url;
          const response = await fetch(url);
          if (!response.ok) {
            throw new Error(`Impossible de récupérer ${segment.url} (${response.statusText})`);
          }
          const buffer = await response.arrayBuffer();
          if (segment.sha256) {
            const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', buffer));
            const hex = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
            if (hex !== segment.sha256) throw new Error(`Fichier corrompu : ${segment.url}`);
          }
          return {
            data: new Uint8Array(buffer),
            address: segment.address
          };
        })
      );

      const totalBytes = downloaded.reduce((sum, seg) => sum + seg.data.length, 0);
      const fileOffsets = [];
      let cumulative = 0;
      for (const seg of downloaded) {
        fileOffsets.push(cumulative);
        cumulative += seg.data.length;
      }

      onProgress?.(0, 'flash_status_writing');
      onLog?.('Écriture flash en cours…', 'sys-out');

      await esploader.writeFlash({
        fileArray: downloaded,
        flashSize: 'keep',
        flashMode: 'keep',
        flashFreq: 'keep',
        eraseAll: false,
        compress: true,
        reportProgress: (fileIndex, written, total) => {
          const base = fileOffsets[fileIndex] ?? 0;
          const percent = totalBytes > 0
            ? Math.min(100, Math.round(((base + written) / totalBytes) * 100))
            : Math.round((written / Math.max(1, total)) * 100);
          onProgress?.(percent, 'flash_status_writing');
        }
      });

      onProgress?.(100, 'flash_status_success');
      onLog?.('Mise à jour terminée ! Redémarrage de la carte…', 'sys-out');

      await transport.setDTR(false);
      await new Promise((resolve) => setTimeout(resolve, 100));
      await transport.setDTR(true);
    } catch (err) {
      onProgress?.(0, 'flash_status_failed');
      onLog?.(`Erreur lors du flash : ${err.message}`, 'sys-err');
      throw err;
    } finally {
      if (transport) {
        try {
          await transport.disconnect();
        } catch (_) {
          // Ignore transport cleanup error
        }
      }
    }
  }
}
