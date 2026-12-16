package com.skyapp.personal_ledger

import android.app.Activity
import android.app.KeyguardManager
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.CancellationSignal
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.MethodChannel

internal class DeviceProtection(private val activity: Activity, messenger: BinaryMessenger) {
    // All prompt requests and callbacks run on the main thread, including across tasks.
    private companion object {
        var promptInUse = false
    }

    private val channel = MethodChannel(messenger, "personal_ledger/device_protection")
    private val handler = Handler(Looper.getMainLooper())
    private val lifecycle = DeviceProtectionLifecycle(Build.VERSION.SDK_INT)
    private var active: CancellationSignal? = null
    private var reply: MethodChannel.Result? = null
    private val timeout = Runnable { cancel() }

    init {
        channel.setMethodCallHandler { call, result ->
            when (call.method) {
                "available" -> result.success(available())
                "authenticate" -> authenticate(result)
                else -> result.notImplemented()
            }
        }
    }

    fun onResume() {
        apply(lifecycle.onResume(SystemClock.elapsedRealtime(), activityUnavailable()))
    }

    fun onUserLeaveHint() {
        apply(lifecycle.onUserLeaveHint())
    }

    fun onPause() {
        apply(lifecycle.onPause(activityUnavailable()))
    }

    fun onStop() {
        apply(lifecycle.onStop())
    }

    fun dispose() {
        apply(lifecycle.abort())
        channel.setMethodCallHandler(null)
    }

    private fun activityUnavailable() = activity.isFinishing || activity.isDestroyed

    private fun foreground() = lifecycle.isResumed && !activityUnavailable()

    @Suppress("DEPRECATION")
    private fun available(): Boolean {
        if (Build.VERSION.SDK_INT < 29 || !foreground()) return false
        return try {
            val manager = activity.getSystemService(BiometricManager::class.java)
            if (Build.VERSION.SDK_INT >= 30) {
                manager?.canAuthenticate(authenticators()) == BiometricManager.BIOMETRIC_SUCCESS
            } else {
                activity.getSystemService(KeyguardManager::class.java)?.isDeviceSecure == true ||
                    manager?.canAuthenticate() == BiometricManager.BIOMETRIC_SUCCESS
            }
        } catch (_: RuntimeException) {
            false
        }
    }

    @android.annotation.TargetApi(30)
    private fun authenticators() = BiometricManager.Authenticators.BIOMETRIC_WEAK or
        BiometricManager.Authenticators.DEVICE_CREDENTIAL

    @Suppress("DEPRECATION")
    private fun authenticate(result: MethodChannel.Result) {
        if (Build.VERSION.SDK_INT < 29 || promptInUse || !available()) {
            result.success(false)
            return
        }
        val signal = CancellationSignal()
        val deadline = SystemClock.elapsedRealtime() + 60_000
        if (!lifecycle.beginAuth(deadline)) {
            result.success(false)
            return
        }
        promptInUse = true
        active = signal
        reply = result
        handler.postDelayed(timeout, 60_000)
        try {
            val builder = BiometricPrompt.Builder(activity).setTitle(activity.getString(R.string.ledger_verify))
            if (Build.VERSION.SDK_INT >= 30) builder.setAllowedAuthenticators(authenticators())
            else builder.setDeviceCredentialAllowed(true)
            builder.build().authenticate(
                signal, activity.mainExecutor,
                object : BiometricPrompt.AuthenticationCallback() {
                    override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                        if (active === signal) {
                            apply(
                                lifecycle.onAuthSucceeded(
                                    SystemClock.elapsedRealtime(),
                                    activityUnavailable(),
                                ),
                            )
                        }
                    }

                    override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                        if (active === signal) cancel()
                    }

                    override fun onAuthenticationFailed() {
                        if (active === signal) cancel()
                    }
                },
            )
        } catch (_: RuntimeException) {
            cancel()
        }
    }

    private fun cancel() {
        apply(lifecycle.abort())
    }

    private fun apply(transition: DeviceProtectionTransition) {
        transition.credentialPause?.let { allowed ->
            channel.invokeMethod("credentialPause", allowed)
        }
        val signal = active
        if (transition.finishWith != null) {
            finish(transition.finishWith)
        }
        if (transition.cancelPrompt && signal != null) {
            runCatching { signal.cancel() }
        }
    }

    private fun finish(success: Boolean) {
        handler.removeCallbacks(timeout)
        promptInUse = false
        active = null
        val result = reply
        reply = null
        result?.success(success)
    }
}
