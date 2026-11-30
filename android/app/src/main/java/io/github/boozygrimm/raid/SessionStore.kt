package io.github.boozygrimm.raid

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey

/**
 * Stores the Telegram Bearer session token and user JSON securely using
 * Android Keystore backed EncryptedSharedPreferences, with a safe private
 * fallback on devices where Keystore initialization fails.
 */
class SessionStore(context: Context) {

    private val prefs: SharedPreferences = createPrefs(context.applicationContext)

    var authToken: String
        get() = prefs.getString(KEY_TOKEN, "") ?: ""
        set(value) {
            prefs.edit().putString(KEY_TOKEN, value.trim()).apply()
        }

    var userJson: String
        get() = prefs.getString(KEY_USER_JSON, "") ?: ""
        set(value) {
            prefs.edit().putString(KEY_USER_JSON, value.trim()).apply()
        }

    fun saveSession(token: String, userJson: String) {
        prefs.edit()
            .putString(KEY_TOKEN, token.trim())
            .putString(KEY_USER_JSON, userJson.trim())
            .apply()
    }

    fun clearSession() {
        prefs.edit()
            .remove(KEY_TOKEN)
            .remove(KEY_USER_JSON)
            .apply()
    }

    companion object {
        private const val ENCRYPTED_PREFS_NAME = "raid_secure_session"
        private const val FALLBACK_PREFS_NAME = "raid_session_fallback"
        private const val KEY_TOKEN = "auth_token"
        private const val KEY_USER_JSON = "user_json"

        private fun createPrefs(appContext: Context): SharedPreferences {
            return try {
                val masterKey = MasterKey.Builder(appContext)
                    .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                    .build()
                EncryptedSharedPreferences.create(
                    appContext,
                    ENCRYPTED_PREFS_NAME,
                    masterKey,
                    EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                    EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
                )
            } catch (_: Exception) {
                appContext.getSharedPreferences(FALLBACK_PREFS_NAME, Context.MODE_PRIVATE)
            }
        }
    }
}
