package com.skyapp.personal_ledger

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DeviceProtectionLifecycleTest {
    @Test
    fun api29CredentialPausePreservesAuthAndCompletesOnResume() {
        val lifecycle = DeviceProtectionLifecycle(sdkInt = 29)
        assertEquals(DeviceProtectionTransition(), lifecycle.onResume(100, false))
        assertTrue(lifecycle.beginAuth(deadlineMs = 60_100))

        val pause = lifecycle.onPause(finishingOrDestroyed = false)
        assertEquals(DeviceProtectionTransition(credentialPause = true), pause)
        assertTrue(lifecycle.isAuthenticating)

        val stop = lifecycle.onStop()
        assertEquals(DeviceProtectionTransition(), stop)
        assertTrue(lifecycle.isAuthenticating)

        val auth = lifecycle.onAuthSucceeded(nowMs = 1_500, finishingOrDestroyed = false)
        assertEquals(DeviceProtectionTransition(), auth)
        assertTrue(lifecycle.isAuthenticating)

        val resume = lifecycle.onResume(nowMs = 1_520, finishingOrDestroyed = false)
        assertEquals(DeviceProtectionTransition(finishWith = true), resume)
        assertFalse(lifecycle.isAuthenticating)
    }

    @Test
    fun api29UserLeaveHintCancelsCredentialPromptImmediately() {
        val lifecycle = DeviceProtectionLifecycle(sdkInt = 29)
        lifecycle.onResume(100, false)
        assertTrue(lifecycle.beginAuth(deadlineMs = 60_100))

        val leave = lifecycle.onUserLeaveHint()
        assertEquals(
            DeviceProtectionTransition(
                finishWith = false,
                cancelPrompt = true,
                credentialPause = false,
            ),
            leave,
        )
        assertFalse(lifecycle.isAuthenticating)

        val pause = lifecycle.onPause(finishingOrDestroyed = false)
        assertEquals(DeviceProtectionTransition(), pause)
    }

    @Test
    fun api29ExpiredDeadlineRejectsDeferredAuthOnResume() {
        val lifecycle = DeviceProtectionLifecycle(sdkInt = 29)
        lifecycle.onResume(100, false)
        assertTrue(lifecycle.beginAuth(deadlineMs = 5_000))
        assertEquals(true, lifecycle.onPause(finishingOrDestroyed = false).credentialPause)
        assertNull(lifecycle.onAuthSucceeded(nowMs = 4_900, finishingOrDestroyed = false).finishWith)

        val resume = lifecycle.onResume(nowMs = 5_001, finishingOrDestroyed = false)
        assertEquals(DeviceProtectionTransition(finishWith = false), resume)
    }

    @Test
    fun api30CancelsPromptOnPauseWithoutCredentialTransition() {
        val lifecycle = DeviceProtectionLifecycle(sdkInt = 30)
        lifecycle.onResume(100, false)
        assertTrue(lifecycle.beginAuth(deadlineMs = 60_100))

        val pause = lifecycle.onPause(finishingOrDestroyed = false)
        assertEquals(
            DeviceProtectionTransition(
                finishWith = false,
                cancelPrompt = true,
                credentialPause = false,
            ),
            pause,
        )
        assertFalse(lifecycle.isAuthenticating)
    }
}
