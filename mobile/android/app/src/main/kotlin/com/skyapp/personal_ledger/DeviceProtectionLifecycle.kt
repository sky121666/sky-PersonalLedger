package com.skyapp.personal_ledger

internal data class DeviceProtectionTransition(
    val finishWith: Boolean? = null,
    val cancelPrompt: Boolean = false,
    val credentialPause: Boolean? = null,
)

/**
 * Tracks activity and Android 10 (API 29) device-credential lifecycle state for
 * [DeviceProtection].
 */
internal class DeviceProtectionLifecycle(private val sdkInt: Int) {
    private var resumed = false
    private var authenticating = false
    private var deadlineMs = 0L
    private var userLeft = false
    private var inCredentialTransition = false
    private var pendingSuccess = false

    val isResumed: Boolean
        get() = resumed

    val isAuthenticating: Boolean
        get() = authenticating

    fun beginAuth(deadlineMs: Long): Boolean {
        if (authenticating) return false
        authenticating = true
        this.deadlineMs = deadlineMs
        userLeft = false
        inCredentialTransition = false
        pendingSuccess = false
        return true
    }

    fun onResume(nowMs: Long, finishingOrDestroyed: Boolean): DeviceProtectionTransition {
        resumed = true
        userLeft = false
        inCredentialTransition = false
        if (!authenticating || !pendingSuccess) {
            return DeviceProtectionTransition()
        }
        val approved = !finishingOrDestroyed && nowMs < deadlineMs
        resetSession()
        return DeviceProtectionTransition(finishWith = approved)
    }

    fun onUserLeaveHint(): DeviceProtectionTransition {
        userLeft = true
        if (!authenticating) {
            return DeviceProtectionTransition()
        }
        resetSession()
        return DeviceProtectionTransition(
            finishWith = false,
            cancelPrompt = true,
            credentialPause = false,
        )
    }

    fun onPause(finishingOrDestroyed: Boolean): DeviceProtectionTransition {
        resumed = false
        if (!authenticating) {
            return DeviceProtectionTransition()
        }
        if (sdkInt == 29 && !userLeft && !finishingOrDestroyed) {
            inCredentialTransition = true
            return DeviceProtectionTransition(credentialPause = true)
        }
        resetSession()
        return DeviceProtectionTransition(
            finishWith = false,
            cancelPrompt = true,
            credentialPause = false,
        )
    }

    fun onStop(): DeviceProtectionTransition {
        if (!authenticating || inCredentialTransition) {
            return DeviceProtectionTransition()
        }
        resetSession()
        return DeviceProtectionTransition(
            finishWith = false,
            cancelPrompt = true,
            credentialPause = false,
        )
    }

    fun onAuthSucceeded(nowMs: Long, finishingOrDestroyed: Boolean): DeviceProtectionTransition {
        if (!authenticating) {
            return DeviceProtectionTransition()
        }
        if (finishingOrDestroyed || userLeft || nowMs >= deadlineMs) {
            val notifyPauseEnd = inCredentialTransition
            resetSession()
            return DeviceProtectionTransition(
                finishWith = false,
                credentialPause = if (notifyPauseEnd) false else null,
            )
        }
        if (resumed) {
            resetSession()
            return DeviceProtectionTransition(finishWith = true)
        }
        if (inCredentialTransition) {
            pendingSuccess = true
            return DeviceProtectionTransition()
        }
        resetSession()
        return DeviceProtectionTransition(finishWith = false)
    }

    fun abort(): DeviceProtectionTransition {
        if (!authenticating) {
            return DeviceProtectionTransition()
        }
        val notifyPauseEnd = inCredentialTransition
        resetSession()
        return DeviceProtectionTransition(
            finishWith = false,
            cancelPrompt = true,
            credentialPause = if (notifyPauseEnd) false else null,
        )
    }

    private fun resetSession() {
        authenticating = false
        deadlineMs = 0L
        inCredentialTransition = false
        pendingSuccess = false
    }
}
