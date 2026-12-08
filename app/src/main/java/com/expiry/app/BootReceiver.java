package com.expiry.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.provider.Settings;

/**
 * 开机自启动：设备开机后自动拉起悬浮球服务。
 * 同时累加开机计数 bootCount，供前端判断“设备已重启”并自动退出闭店界面。
 */
public class BootReceiver extends BroadcastReceiver {
    public static final String PREFS = "store_timer_prefs";
    public static final String KEY_BOOT_COUNT = "boot_count";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(action)
                && !"android.intent.action.QUICKBOOT_POWERON".equals(action)
                && !"com.htc.intent.action.QUICKBOOT_POWERON".equals(action)) {
            return;
        }

        SharedPreferences sp = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        int count = sp.getInt(KEY_BOOT_COUNT, 0);
        sp.edit().putInt(KEY_BOOT_COUNT, count + 1).commit();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(context)) {
            return; // 未授予悬浮窗权限时无法显示悬浮球
        }

        Intent service = new Intent(context, FloatingService.class);
        service.putExtra(FloatingService.EXTRA_FROM_BOOT, true);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(service);
            } else {
                context.startService(service);
            }
        } catch (Exception ignored) {
        }
    }
}
