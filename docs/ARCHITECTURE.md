# 🏗️ Architecture Front-End — Wasp-TX Web Console

Ce document décrit l'architecture modulaire unifiée de l'interface web de configuration et de suivi du tracker émetteur **Wasp-TX**. Elle partage exactement le même socle `css/` et `js/core/` que la station sol **RocketStation-LoRa32 (RX)**.

---

## 🗂️ 1. Structure des Fichiers (`docs/`)

```text
docs/
├── css/                         # Socle CSS partagé à l'identique (RX & TX)
│   ├── tokens.css               # Palette sombre, polices, rayons, espacements
│   ├── base.css                 # Reset, accessibilité clavier, prefers-reduced-motion
│   ├── components.css           # Composants UI (cartes, formulaires, tables, terminal, carte)
│   └── layout.css               # En-tête sticky, grille 12 colonnes, breakpoints responsive
├── js/
│   ├── core/                    # Classes ES6 partagées à l'identique (RX & TX)
│   │   ├── I18nManager.js       # Localisation FR/EN + propagation lang-changed
│   │   ├── SerialPortManager.js # Transport Web Serial + file d'attente séquentielle d'écriture
│   │   ├── FrameDecoder.js      # CRC16-CCITT, décodage binaire NectarMC/WASP & FrameStreamParser
│   │   ├── EspFlasher.js        # Flash USB ESP32 via esptool-js
│   │   ├── TerminalView.js      # Console logs + aide-mémoire AT accessible
│   │   ├── MapView.js           # Cartographie Leaflet (marqueur, pulsation, trajectoire 50 pts)
│   │   └── StorageManager.js    # Utilitaire LocalStorage / IndexedDB
│   └── app/                     # Couche métier spécifique Wasp-TX (TX)
│       ├── translations.js      # Dictionnaire FR/EN TX
│       ├── WaspLiveView.js      # 6 indicateurs de télémétrie décryptée
│       ├── TelemetryTableView.js# Tableau des trames reçues + export CSV
│       └── WaspTxApp.js         # Orchestrateur principal (WaspTxApp)
├── firmware/                    # Généré par la CI (non versionné) : index.json + binaires de chaque version
└── index.html                   # Structure sémantique sans style inline
```

---

## 🧩 2. Flux de Données & Classes

*   **`SerialPortManager`** : gère le port COM USB via Web Serial avec file d'attente séquentielle (`sendLine`) pour éviter tout conflit de verrouillage (`WritableStream is locked`).
*   **`FrameStreamParser` & `decodeWaspPayload` (`FrameDecoder.js`)** : isolent les trames binaires `0xEB` (format station sol ou bord direct) et décodent la payload binaire télémétrique de 29 octets (issue de `wasp_payload_t` de 33 octets) avec validation CRC16-CCITT et contrôle de cohérence.
*   **`WaspLiveView` & `MapView`** : mettent à jour les 6 widgets de télémétrie et tracent la position GPS en direct sur Leaflet.
*   **`TelemetryTableView`** : affiche les 50 dernières trames reçues et gère l'export CSV.
*   **`EspFlasher`** : flashe les segments `bootloader.bin`, `partitions.bin` et `firmware_*.bin` selon la carte T-Beam sélectionnée, après contrôle de leur SHA-256.
*   **`FirmwarePicker` (`FirmwareCatalog.js`)** : remplit la liste des versions à partir de `firmware/index.json`, généré par `scripts/firmware_site.py`.
