package com.skyapp.personal_ledger

import android.app.Activity
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.widget.RemoteViews

internal const val TRANSACTION = "com.skyapp.personal_ledger.TRANSACTION"
internal const val SMART = "com.skyapp.personal_ledger.SMART"

private fun launchIntent(context: Context, action: String) =
    Intent(context, MainActivity::class.java).setAction(action)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)

class LedgerShortcutActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val action = intent.action
        if (savedInstanceState == null && action != null && (action == SMART || action == TRANSACTION)) {
            startActivity(launchIntent(this, action))
        }
        finish()
    }
}

class LedgerWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        val views = RemoteViews(context.packageName, R.layout.ledger_widget)
        for ((view, action) in listOf(R.id.ledger_transaction to TRANSACTION, R.id.ledger_smart to SMART)) {
            views.setOnClickPendingIntent(
                view,
                PendingIntent.getActivity(context, view, launchIntent(context, action), PendingIntent.FLAG_IMMUTABLE),
            )
        }
        manager.updateAppWidget(ids, views)
    }
}
