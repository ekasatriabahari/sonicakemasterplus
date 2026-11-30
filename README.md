# Sonicake Master+

React Native (JavaScript) companion editor for the Sonicake Pocket Master.

## Current UI foundation

- Dark studio interface with high-contrast lime accent.
- Preset browser and preset switching preview.
- Horizontal signal chain with selectable effect blocks.
- Long-press + horizontal drag to reorder effect blocks.
- Effect bypass toggles, parameter panel, and add-effect sheet.
- Device, IR/NAM library, and Tone3000 entry screens (connection/integration placeholders).

> The current screen uses local demo data. It does not yet communicate with the Pocket Master, persist presets, upload IR/NAM, or access Tone3000. These will be implemented in later phases.

## Tech stack

- React Native 0.88
- JavaScript
- Android first
- Kotlin native MIDI bridge planned for USB-MIDI and BLE-MIDI
- Rust/JNI NAM conversion planned

## Run locally

Requirements: Node.js >= 22.11, JDK 17, Android Studio and Android SDK configured.

```bash
npm install
npm start
```

In another terminal:

```bash
npm run android
```

## Planned implementation

1. Pocket Master protocol engine and tests.
2. Android USB-MIDI and BLE-MIDI transport.
3. Device discovery, live state sync and preset editor binding.
4. IR manager and upload verification.
5. NAM validation/conversion and profile upload.
6. Tone3000 OAuth/API integration and local file library.

## Source reference

The original SonicMaster project is used as a protocol and behavior reference. Its MIT license and required notices will be retained when source logic is ported. Third-party dependency and asset licenses will be reviewed separately.
