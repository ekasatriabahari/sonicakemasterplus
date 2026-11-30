package com.sonicakemasterplus

import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.media.midi.MidiDevice
import android.media.midi.MidiDeviceInfo
import android.media.midi.MidiManager
import android.media.midi.MidiReceiver
import android.os.Handler
import android.os.Looper
import java.io.ByteArrayOutputStream
import java.util.concurrent.atomic.AtomicBoolean
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.modules.core.DeviceEventManagerModule

class PocketMidiModule(private val context: ReactApplicationContext) :
  ReactContextBaseJavaModule(context) {
  private val midiManager = context.getSystemService(Context.MIDI_SERVICE) as MidiManager
  private val mainHandler = Handler(Looper.getMainLooper())
  private var midiDevice: MidiDevice? = null
  private var inputPort: android.media.midi.MidiInputPort? = null
  private var outputPort: android.media.midi.MidiOutputPort? = null
  private var bleScanner: android.bluetooth.le.BluetoothLeScanner? = null
  private var scanCallback: ScanCallback? = null
  private var listenerCount = 0
  private val sysexBuffer = ByteArrayOutputStream()
  private var collectingSysEx = false

  override fun getName() = "PocketMidi"

  private fun emit(name: String, payload: com.facebook.react.bridge.WritableMap) {
    // MidiReceiver callbacks run on Android MIDI dispatch threads. React Native
    // device events must be delivered on the main thread to avoid dropping RX
    // notifications during BLE/USB traffic.
    val dispatch = Runnable {
      if (context.hasActiveReactInstance()) {
        context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java).emit(name, payload)
      }
    }
    if (Looper.myLooper() == Looper.getMainLooper()) dispatch.run()
    else mainHandler.post(dispatch)
  }

  private fun state(value: String, detail: String? = null) {
    val map = Arguments.createMap()
    map.putString("state", value)
    if (detail != null) map.putString("detail", detail)
    emit("pocketMidiConnection", map)
  }

  @ReactMethod
  fun addListener(eventName: String) { listenerCount += 1 }

  @ReactMethod
  fun removeListeners(count: Int) { listenerCount = (listenerCount - count).coerceAtLeast(0) }

  @ReactMethod
  fun listUsbDevices(promise: Promise) {
    try {
      val result = Arguments.createArray()
      midiManager.devices.forEach { info ->
        if (info.type == MidiDeviceInfo.TYPE_USB) {
          val item = Arguments.createMap()
          item.putInt("id", info.id)
          item.putString("name", info.properties.getString(MidiDeviceInfo.PROPERTY_NAME) ?: "USB MIDI")
          item.putString("manufacturer", info.properties.getString(MidiDeviceInfo.PROPERTY_MANUFACTURER) ?: "")
          item.putString("product", info.properties.getString(MidiDeviceInfo.PROPERTY_PRODUCT) ?: "")
          item.putInt("inputPorts", info.inputPortCount)
          item.putInt("outputPorts", info.outputPortCount)
          result.pushMap(item)
        }
      }
      promise.resolve(result)
    } catch (error: Exception) {
      promise.reject("USB_ENUMERATION_FAILED", error)
    }
  }

  @ReactMethod
  fun connectUsb(deviceId: Int, promise: Promise) {
    disconnectInternal()
    val info = midiManager.devices.firstOrNull { it.id == deviceId && it.type == MidiDeviceInfo.TYPE_USB }
    if (info == null) {
      promise.reject("MIDI_DEVICE_NOT_FOUND", "USB MIDI device is no longer available")
      return
    }
    midiManager.openDevice(info, { device ->
      if (device == null) {
        promise.reject("MIDI_OPEN_FAILED", "Android could not open the USB MIDI device")
        return@openDevice
      }
      try {
        midiDevice = device
        if (info.inputPortCount > 0) inputPort = device.openInputPort(0)
        if (inputPort == null) throw IllegalStateException("USB MIDI device has no app-to-device input port")
        if (info.outputPortCount > 0) {
          outputPort = device.openOutputPort(0)
          outputPort?.connect(object : MidiReceiver() {
            override fun onSend(data: ByteArray, offset: Int, count: Int, timestamp: Long) {
              emitSysExMessages(data, offset, count, "usb")
            }
          })
        }
        if (outputPort == null) {
          throw IllegalStateException("USB MIDI device has no device-to-app output port; two-way MIDI communication is unavailable")
        }
        state("connected", "usb")
        promise.resolve(true)
      } catch (error: Exception) {
        disconnectInternal()
        promise.reject("MIDI_PORT_FAILED", error)
      }
    }, mainHandler)
  }

  @ReactMethod
  fun startBleScan(promise: Promise) {
    try {
      val adapter = BluetoothAdapter.getDefaultAdapter()
      if (adapter == null || !adapter.isEnabled) {
        promise.reject("BLUETOOTH_UNAVAILABLE", "Bluetooth is unavailable or disabled")
        return
      }
      val scanner = adapter.bluetoothLeScanner
      if (scanner == null) {
        promise.reject("BLE_SCAN_UNAVAILABLE", "BLE scanner is unavailable")
        return
      }
      stopBleScanInternal()
      bleScanner = scanner
      scanCallback = object : ScanCallback() {
        override fun onScanResult(callbackType: Int, result: ScanResult) {
          val device = result.device
          // BLE names may arrive in the scan response, not the first
          // advertisement. Use active low-latency scanning and refresh the
          // row whenever Android delivers a later result for the same address.
          val advertisedName = result.scanRecord?.deviceName?.trim()?.takeIf { it.isNotEmpty() }
          val systemName = try { device.name?.trim()?.takeIf { it.isNotEmpty() } } catch (_: SecurityException) { null }
          val name = advertisedName ?: systemName ?: "Perangkat BLE • ${device.address.takeLast(5)}"
          val serviceUuids = result.scanRecord?.serviceUuids?.map { it.uuid.toString() } ?: emptyList()
          // Match the standard BLE-MIDI GATT service, as SonicMaster does.
          // Do not infer MIDI support from a device name: ordinary BLE devices
          // may contain words such as "MIDI", "Pocket", or "Sonicake".
          val isMidi = serviceUuids.any {
            it.equals("03b80e5a-ede8-4b33-a751-6ce34ec4c700", true)
          }
          // Only expose BLE MIDI devices to the pairing screen.
          if (isMidi) {
            val item = Arguments.createMap()
            item.putString("address", device.address)
            item.putString("name", name)
            item.putInt("rssi", result.rssi)
            item.putBoolean("isMidi", true)
            emit("pocketMidiBleDevice", item)
          }
        }

        override fun onBatchScanResults(results: MutableList<ScanResult>) {
          results.forEach { onScanResult(ScanSettings.CALLBACK_TYPE_ALL_MATCHES, it) }
        }

        override fun onScanFailed(errorCode: Int) {
          val item = Arguments.createMap()
          item.putString("state", "scan_failed")
          item.putInt("errorCode", errorCode)
          emit("pocketMidiConnection", item)
        }
      }
      val settings = ScanSettings.Builder()
        .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
        .setCallbackType(ScanSettings.CALLBACK_TYPE_ALL_MATCHES)
        .setReportDelay(0L)
        .build()
      scanner.startScan(null, settings, scanCallback)
      promise.resolve(true)
    } catch (error: Exception) {
      promise.reject("BLE_SCAN_FAILED", error)
    }
  }

  @ReactMethod
  fun stopBleScan(promise: Promise) {
    stopBleScanInternal()
    promise.resolve(true)
  }

  private fun stopBleScanInternal() {
    try {
      if (scanCallback != null) bleScanner?.stopScan(scanCallback)
    } catch (_: Exception) {}
    scanCallback = null
    bleScanner = null
  }

  @ReactMethod
  fun connectBle(address: String, promise: Promise) {
    try {
      val adapter = BluetoothAdapter.getDefaultAdapter()
      if (adapter == null) {
        promise.reject("BLUETOOTH_UNAVAILABLE", "Bluetooth adapter is unavailable")
        return
      }
      stopBleScanInternal()
      disconnectInternal()
      state("connecting", "ble")
      val device: BluetoothDevice = adapter.getRemoteDevice(address)
      val completed = AtomicBoolean(false)
      val timeout = Runnable {
        if (completed.compareAndSet(false, true)) {
          disconnectInternal()
          state("connection_failed", "BLE MIDI connection timed out")
          promise.reject("BLE_MIDI_OPEN_TIMEOUT", "Pocket Master tidak merespons proses koneksi BLE dalam 15 detik. Pastikan perangkat tidak sedang terhubung ke aplikasi lain, lalu coba lagi.")
        }
      }
      mainHandler.postDelayed(timeout, 15000L)
      midiManager.openBluetoothDevice(device, { opened ->
        if (!completed.compareAndSet(false, true)) {
          try { opened?.close() } catch (_: Exception) {}
          return@openBluetoothDevice
        }
        mainHandler.removeCallbacks(timeout)
        if (opened == null) {
          state("connection_failed", "Android returned no BLE MIDI device")
          promise.reject("BLE_MIDI_OPEN_FAILED", "Android gagal membuka Pocket Master sebagai perangkat BLE-MIDI. Putuskan koneksi Bluetooth dari aplikasi lain lalu coba lagi.")
          return@openBluetoothDevice
        }
        try {
          midiDevice = opened
          if (opened.info.inputPortCount > 0) inputPort = opened.openInputPort(0)
          if (inputPort == null) throw IllegalStateException("BLE MIDI device has no app-to-device input port")
          if (opened.info.outputPortCount > 0) {
            outputPort = opened.openOutputPort(0)
            outputPort?.connect(object : MidiReceiver() {
              override fun onSend(data: ByteArray, offset: Int, count: Int, timestamp: Long) {
                emitSysExMessages(data, offset, count, "ble")
              }
            })
          }
          if (outputPort == null) throw IllegalStateException("BLE MIDI device has no device-to-app output port; two-way MIDI communication is unavailable")
          state("connected", "ble")
          promise.resolve(true)
        } catch (error: Exception) {
          disconnectInternal()
          state("connection_failed", error.message)
          promise.reject("BLE_MIDI_PORT_FAILED", error)
        }
      }, mainHandler)
    } catch (error: Exception) {
      state("connection_failed", error.message)
      promise.reject("BLE_MIDI_CONNECT_FAILED", error)
    }
  }

  private fun emitSysExMessages(data: ByteArray, offset: Int, count: Int, transport: String) {
    for (index in offset until offset + count) {
      val value = data[index].toInt() and 0xff
      if (value in 0xf8..0xfe && value != 0xf7) continue
      if (!collectingSysEx) {
        if (value == 0xf0) {
          collectingSysEx = true
          sysexBuffer.reset()
          sysexBuffer.write(value)
        }
      } else {
        sysexBuffer.write(value)
        if (sysexBuffer.size() > 1000000) {
          collectingSysEx = false
          sysexBuffer.reset()
          continue
        }
        if (value == 0xf7) {
          val complete = sysexBuffer.toByteArray()
          collectingSysEx = false
          sysexBuffer.reset()
          val bytes = Arguments.createArray()
          complete.forEach { bytes.pushInt(it.toInt() and 0xff) }
          val event = Arguments.createMap()
          event.putArray("bytes", bytes)
          event.putString("transport", transport)
          emit("pocketMidiData", event)
        }
      }
    }
  }

  @ReactMethod
  fun sendSysEx(data: ReadableArray, promise: Promise) {
    val port = inputPort
    if (port == null) {
      promise.reject("MIDI_NOT_CONNECTED", "No MIDI output port is open")
      return
    }
    try {
      val bytes = ByteArray(data.size()) { index -> data.getInt(index).toByte() }
      port.send(bytes, 0, bytes.size, System.nanoTime())
      promise.resolve(true)
    } catch (error: Exception) {
      promise.reject("MIDI_SEND_FAILED", error)
    }
  }

  @ReactMethod
  fun disconnect(promise: Promise) {
    disconnectInternal()
    promise.resolve(true)
  }

  private fun disconnectInternal() {
    try { inputPort?.close() } catch (_: Exception) {}
    try { outputPort?.close() } catch (_: Exception) {}
    try { midiDevice?.close() } catch (_: Exception) {}
    inputPort = null
    outputPort = null
    midiDevice = null
    collectingSysEx = false
    sysexBuffer.reset()
    state("disconnected")
  }

  override fun invalidate() {
    stopBleScanInternal()
    disconnectInternal()
    super.invalidate()
  }
}
