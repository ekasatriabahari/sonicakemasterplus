# Sonicake Master+

React Native (JavaScript) Android companion editor for Sonicake Pocket Master.

## Implemented foundations

- Nine fixed Pocket Master signal-chain modules (NR, FX1, DRV, AMP, IR, EQ, FX2, DLY, RVB); algorithm selection is scoped to the selected module.
- Imported effect definitions, command templates, model capabilities, parameter tables, and preset/name reference maps from the MIT-licensed SonicMaster project.
- SysEx framing, nibble/CRC helpers, inbound classification, multi-packet reassembly, and serialized ACK transaction queue.
- Android native USB-MIDI and BLE-MIDI bridge using Android `MidiManager`, including USB enumeration, BLE scanning, connection state, SysEx send, and complete SysEx receive events.
- TONE3000 OAuth 2.0 Authorization Code + PKCE flow, encrypted Android Keystore token storage, refresh-token handling, catalog search, model listing, and user-triggered NAM/WAV download.
- Local TONE3000 download index with source, creator, license, tone/model IDs, architecture, and local file path metadata.
- Windows release APK Gradle script: `npm run android:release`.

## TONE3000 setup

1. Create an application in your TONE3000 developer settings.
2. Copy its **publishable** `t3k_pub_...` key into `src/integrations/tone3000/config.js`.
3. Register this exact redirect URI in the TONE3000 application:

   `sonicakemasterplus://tone3000/oauth/callback`

4. Never put a `t3k_cs_...` secret key in the Android app.

TONE3000 downloads are explicit user actions. NAM files are stored in the local library for subsequent validation/conversion. IR WAV files are decoded, downmixed, resampled to 44.1 kHz, converted to 512 int24 taps, chunked and uploaded with per-chunk ACK retries plus flash-commit verification. NAM files are architecture-validated and stored; NAM-to-CLO conversion remains pending.

## Android release APK (Windows)

Requirements:
- Node.js >= 22.11
- JDK 17
- Android SDK / build-tools installed
- Android SDK environment configured

From the project root:

```powershell
npm install
npm run android:release
```

APK output:

`android/app/build/outputs/apk/release/app-release.apk`

This project currently uses the repository's debug keystore as a local release-signing fallback so an installable APK can be generated without creating a keystore during development. This is suitable for local sideload testing only, **not Play Store distribution**. For distribution, configure a private upload keystore via `MYAPP_UPLOAD_STORE_FILE`, `MYAPP_UPLOAD_KEY_ALIAS`, `MYAPP_UPLOAD_STORE_PASSWORD`, and `MYAPP_UPLOAD_KEY_PASSWORD` in your local Gradle properties; never commit the keystore or passwords.

Android Developer Options are not required to build the release APK. USB debugging is not required for Gradle APK generation.

## Important verification status

No Android Gradle build, JavaScript test suite, CI workflow, or physical Pocket Master test has been run from this repository-editing session. The native bridge and Tone3000 flow therefore need a local release build and device validation before being considered production-ready.

The editor's preset data and parameter interactions remain a UI preview; live preset/effect/parameter synchronization, preset save/rename, and footswitch/global-setting UI binding are not complete. IR WAV transfer is implemented with chunk ACK retries and flash-commit checks, but has not been verified against a physical Pocket Master. NAM architecture validation and local storage are implemented; NAM-to-CLO DSP conversion and User Profile upload are still pending. Command builders are present but are not yet bound to the editor controls.

## Source and attribution

The original [SonicMaster](https://github.com/Skyggedans/SonicMaster) project is used as a protocol/data reference. Its MIT license and copyright attribution are retained in this repository. Third-party dependencies retain their respective licenses.
