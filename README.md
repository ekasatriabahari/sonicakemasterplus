# Sonicake Master+

React Native (JavaScript) companion editor for the Sonicake Pocket Master.

## Current UI foundation

- Dark studio interface with preset browser and preset switching preview.
- Horizontal effect chain with selectable blocks, bypass toggles, and long-press drag reordering.
- Effect parameter panel and categorized Add Effect sheet.
- Device, IR/NAM library, and Tone3000 entry screens.

## Pocket Master reference data (implemented)\n\n- Imported original command frames, effect definitions, model capabilities, parameter lookup tables, module map, and character map from SonicMaster.\n- Effect catalogue adapters resolve the actual effect IDs available in each Pocket Master module.\n- Preset-state, selected-effect, parameter, preset-name, and five-slot user-name decoders are ported to JavaScript.\n\n## Protocol foundation (implemented)

- Strict hex/byte conversion and Sonicake nibble expansion/collapse.
- CRC-8/SMBUS and CRC-16/MODBUS primitives.
- USB vs BLE SysEx frame adaptation.
- BLE notification normalization to F0-led SysEx.
- Inbound ACK / preset modified / preset saved / terminator classification.
- Multi-packet SysEx response reassembly.
- Standard nibble-expanded SysEx write-frame and preset-field frame builders.
- Serialized ACK transaction queue to prevent concurrent commands consuming each other's ACK.

> Protocol functions are ported against the open-source SonicMaster reference. The transport is not connected to a physical Pocket Master yet; captured-frame parity and hardware behavior must be verified before enabling device writes.

## Tech stack

- React Native 0.88
- JavaScript
- Android first
- Kotlin native USB-MIDI and BLE-MIDI bridge planned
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

## Next implementation phases

1. Kotlin Android MIDI transport: USB device enumeration, BLE MIDI scan/connect, packet events.
2. Device session service: serialized request/response, session initialization, live preset state.
3. Port preset/effect definitions and command tables from SonicMaster.
4. Bind the editor UI to live device state and persist preset drafts.
5. IR upload with ACK retry and flash-commit verification.
6. NAM validation/conversion and user-profile upload.
7. Tone3000 OAuth/API integration and local file library.

## Source reference and license

The original [SonicMaster](https://github.com/Skyggedans/SonicMaster) project is used as a protocol and behavior reference. Its MIT license is included in this repository. Copyright notice: Andrii Klaptsov, 2026. Third-party dependency and asset licenses will be reviewed separately.
