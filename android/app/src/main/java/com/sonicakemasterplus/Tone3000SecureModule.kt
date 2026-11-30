package com.sonicakemasterplus

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.security.KeyStore
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

class Tone3000SecureModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  companion object {
    private const val KEY_ALIAS = "SonicakeMasterPlusTone3000Key"
    private const val PREFS = "sonicake_tone3000_secure"
    private const val GCM_TAG_LENGTH = 128
  }

  override fun getName() = "Tone3000SecureModule"

  private fun getOrCreateKey(): SecretKey {
    val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    val existing = store.getKey(KEY_ALIAS, null) as? SecretKey
    if (existing != null) return existing
    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
    generator.init(
      KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setRandomizedEncryptionRequired(true)
        .build()
    )
    return generator.generateKey()
  }

  private fun encode(bytes: ByteArray) =
    Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)

  private fun encrypt(value: String): String {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
    return encode(cipher.iv) + ":" + encode(cipher.doFinal(value.toByteArray(Charsets.UTF_8)))
  }

  private fun decrypt(value: String): String {
    val parts = value.split(":")
    require(parts.size == 2) { "Invalid encrypted value" }
    val iv = Base64.decode(parts[0], Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
    val encrypted = Base64.decode(parts[1], Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), GCMParameterSpec(GCM_TAG_LENGTH, iv))
    return String(cipher.doFinal(encrypted), Charsets.UTF_8)
  }

  @ReactMethod
  fun generatePkce(promise: Promise) {
    try {
      val random = SecureRandom()
      val verifierBytes = ByteArray(32).also { random.nextBytes(it) }
      val stateBytes = ByteArray(32).also { random.nextBytes(it) }
      val verifier = encode(verifierBytes)
      val state = encode(stateBytes)
      val digest = MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray(Charsets.US_ASCII))
      val result = Arguments.createMap()
      result.putString("codeVerifier", verifier)
      result.putString("codeChallenge", encode(digest))
      result.putString("state", state)
      promise.resolve(result)
    } catch (error: Exception) {
      promise.reject("TONE3000_PKCE_FAILED", error)
    }
  }

  @ReactMethod
  fun setSecureValue(key: String, value: String, promise: Promise) {
    try {
      reactApplicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
        .putString(key, encrypt(value)).apply()
      promise.resolve(true)
    } catch (error: Exception) { promise.reject("TONE3000_SECURE_STORE_FAILED", error) }
  }

  @ReactMethod
  fun getSecureValue(key: String, promise: Promise) {
    try {
      val stored = reactApplicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(key, null)
      promise.resolve(stored?.let { decrypt(it) })
    } catch (error: Exception) { promise.reject("TONE3000_SECURE_READ_FAILED", error) }
  }

  @ReactMethod
  fun removeSecureValue(key: String, promise: Promise) {
    try {
      reactApplicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(key).apply()
      promise.resolve(true)
    } catch (error: Exception) { promise.reject("TONE3000_SECURE_DELETE_FAILED", error) }
  }
}
