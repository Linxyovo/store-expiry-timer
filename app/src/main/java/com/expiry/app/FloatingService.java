package com.expiry.app;

import android.animation.ArgbEvaluator;
import android.animation.ValueAnimator;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.AssetFileDescriptor;
import android.database.ContentObserver;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.ToneGenerator;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.DisplayMetrics;
import android.util.Log;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.view.animation.LinearInterpolator;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;

/**
 * 门店效期计时器 v1.4.1 悬浮窗核心服务。
 * - 常驻悬浮球（不缩边、不半透明），可拖动、动态缩放，单击展开/收起面板
 * - 面板收起时 View.GONE + NOT_FOCUSABLE|NOT_TOUCHABLE，WebView 后台继续计时
 * - 支持自动弹窗 & 最后 5 分钟最终通牒强制锁屏弹窗（未确认废弃前禁止收起）
 * - 红光高频闪烁 + 缩放跳动（单个 ValueAnimator，RK3288 低负载）
 * - 铃声真·无限循环（setLooping + OnCompletionListener 手动 seekTo(0)/start + 看门狗）
 * - 响铃音量默认 100%（支持 50%～100% 调节），停止后恢复原音量
 * - 支持锁定音量键防误触（面板按键拦截 + 全局媒体音量守护）
 */
public class FloatingService extends Service {
    public static final String EXTRA_FROM_BOOT = "from_boot";

    private static final String MODE_IDLE = "idle";
    private static final String MODE_BREW = "brew";
    private static final String MODE_NEAR = "near";
    private static final String MODE_ALERT = "alert";
    private static final String MODE_CLOSED = "closed";

    private WindowManager windowManager;
    private FrameLayout ballContainer;
    private TextView floatingBall;
    private GradientDrawable ballBg;
    private View panelView;
    private WebView webView;
    private WindowManager.LayoutParams ballParams;
    private WindowManager.LayoutParams panelParams;
    private boolean isPanelShowing = false;
    private boolean panelLocked = false;
    private boolean initialized = false;
    private Handler mainHandler;

    private String currentBallText = "";
    private String currentBallMode = "";
    private int currentBallScalePercent = 100;
    private ValueAnimator alertAnimator;
    private final ArgbEvaluator argbEvaluator = new ArgbEvaluator();

    private AudioManager audioManager;
    private MediaPlayer mediaPlayer;
    private boolean alarmActive = false;
    private String alarmRingKey = "default";
    private int alarmVolumePercent = 100;
    private int voiceVolumePercent = 100;
    private boolean previewing, previewVoice;
    private final Runnable previewTimeout = new Runnable() {
        @Override public void run() { endPreview(); }
    };
    private int savedVolume = -1;
    private long lastToneFallbackAt = 0;

    private boolean volumeKeyLocked = true;
    private int lockedVolumeTarget = -1;
    private boolean isSelfChangingVolume = false;
    private ContentObserver volumeObserver;
    private long lastVolLockToastAt = 0;

    private long serviceStartId = 0;
    private boolean startedFromBoot = false;

    // 主线程更新，WebView 桥接线程只读。窗口变化无需等待 JS 的异步回调。
    private volatile int brewPanelEpoch = -1;
    private int panelSequence;
    private long panelShownAt;
    private long lastClockOffset = Long.MIN_VALUE;

    // 私有环形记录。apply 异步落盘，诊断失败不影响计时和声音。
    private synchronized void traceBrew(String event) {
        try {
            SharedPreferences log = getSharedPreferences("brew_trace", MODE_PRIVATE);
            long seq = log.getLong("seq", 0) + 1;
            String row = seq + " " + System.currentTimeMillis() + " " + SystemClock.elapsedRealtime()
                + " " + event.substring(0, Math.min(160, event.length()));
            log.edit().putLong("seq", seq).putString("r" + (seq % 128), row).apply();
        } catch (RuntimeException ignored) {}
    }

    private void checkClockOffset() {
        long offset = System.currentTimeMillis() - SystemClock.elapsedRealtime();
        if (lastClockOffset != Long.MIN_VALUE && Math.abs(offset - lastClockOffset) >= 2000) {
            traceBrew("clock-jump ms=" + (offset - lastClockOffset));
        }
        lastClockOffset = offset;
    }

    private final Runnable tickRunnable = new Runnable() {
        @Override
        public void run() {
            checkClockOffset();
            // 原生心跳：防止部分 WebView 在隐藏状态下节流 JS 定时器
            if (webView != null) {
                try {
                    webView.evaluateJavascript("window.nativeTick&&window.nativeTick()", null);
                } catch (Exception ignored) {
                }
            }
            alarmWatchdog();
            enforceVolumeLock(false);
            mainHandler.postDelayed(this, 1000);
        }
    };

    private class PanelContainer extends FrameLayout {
        public PanelContainer(Context context) {
            super(context);
        }

        @Override
        public boolean dispatchTouchEvent(MotionEvent event) {
            int action = event.getActionMasked();
            if (action == MotionEvent.ACTION_DOWN && isPanelShowing) {
                // 不把展开前已开始的手势授权给新面板，仍由 WebView 正常分发。
                // 连续正常按下共享窗口代次，避免后一指的 DOWN 抢先使前一次 UP 失效。
                if (event.getDownTime() < panelShownAt) brewPanelEpoch = -1;
                else if (brewPanelEpoch < 0) brewPanelEpoch = ++panelSequence;
            } else if (action == MotionEvent.ACTION_CANCEL || action == MotionEvent.ACTION_POINTER_DOWN) {
                brewPanelEpoch = -1;
            }
            return super.dispatchTouchEvent(event);
        }

        @Override
        public boolean dispatchKeyEvent(KeyEvent event) {
            int code = event.getKeyCode();
            if (volumeKeyLocked && (code == KeyEvent.KEYCODE_VOLUME_DOWN
                    || code == KeyEvent.KEYCODE_VOLUME_UP
                    || code == KeyEvent.KEYCODE_VOLUME_MUTE)) {
                if (event.getAction() == KeyEvent.ACTION_DOWN) {
                    showVolumeLockedTip();
                    enforceVolumeLock(false);
                }
                return true;
            }
            if (panelLocked && code == KeyEvent.KEYCODE_BACK) {
                if (event.getAction() == KeyEvent.ACTION_UP) {
                    Toast.makeText(getApplicationContext(), "存在最终通牒物料，请确认废弃处理后再收起", Toast.LENGTH_SHORT).show();
                }
                return true;
            }
            return super.dispatchKeyEvent(event);
        }
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        mainHandler = new Handler(Looper.getMainLooper());
        serviceStartId = System.currentTimeMillis();
        traceBrew("service-start");
        checkClockOffset();
        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        if (audioManager != null) {
            try {
                lockedVolumeTarget = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC);
            } catch (Exception ignored) {
            }
        }
        registerVolumeObserver();
        startForegroundNotification();
        windowManager = (WindowManager) getSystemService(WINDOW_SERVICE);
        try {
            initPanelView();
            initFloatingBall();
            initialized = true;
        } catch (Exception e) {
            Toast.makeText(getApplicationContext(), "悬浮窗创建失败，请检查悬浮窗权限", Toast.LENGTH_LONG).show();
            stopSelf();
            return;
        }
        mainHandler.postDelayed(tickRunnable, 1000);
    }

    private void registerVolumeObserver() {
        try {
            volumeObserver = new ContentObserver(mainHandler) {
                @Override
                public void onChange(boolean selfChange) {
                    super.onChange(selfChange);
                    if (isSelfChangingVolume) return;
                    enforceVolumeLock(true);
                }
            };
            getContentResolver().registerContentObserver(
                Settings.System.CONTENT_URI, true, volumeObserver
            );
        } catch (Exception ignored) {
        }
    }

    private void unregisterVolumeObserver() {
        if (volumeObserver != null) {
            try {
                getContentResolver().unregisterContentObserver(volumeObserver);
            } catch (Exception ignored) {
            }
            volumeObserver = null;
        }
    }

    private void showVolumeLockedTip() {
        long now = System.currentTimeMillis();
        if (now - lastVolLockToastAt < 2500) return;
        lastVolLockToastAt = now;
        Toast.makeText(getApplicationContext(), "已开启音量键锁定，防止误调音量", Toast.LENGTH_SHORT).show();
    }

    private void setStreamVolumeSafe(int vol) {
        if (audioManager == null) return;
        isSelfChangingVolume = true;
        try {
            int maxVol = audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
            int clamped = Math.max(0, Math.min(maxVol, vol));
            audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, clamped, 0);
        } catch (Exception ignored) {
        } finally {
            mainHandler.postDelayed(new Runnable() {
                @Override
                public void run() {
                    isSelfChangingVolume = false;
                }
            }, 120);
        }
    }

    private int calcAlarmTargetVolume() {
        if (audioManager == null) return 0;
        int maxVol = audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
        int percent = (!voiceToken.isEmpty() || previewVoice) ? voiceVolumePercent : alarmVolumePercent;
        return Math.round(maxVol * (percent / 100f));
    }

    private void enforceVolumeLock(boolean fromObserver) {
        if (audioManager == null || isSelfChangingVolume) return;
        if (!volumeKeyLocked && !previewing && !alarmActive && voiceToken.isEmpty()) return;
        try {
            int current = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC);
            int target;
            if (previewing || alarmActive || !voiceToken.isEmpty()) {
                target = calcAlarmTargetVolume();
            } else {
                if (lockedVolumeTarget < 0) {
                    lockedVolumeTarget = current;
                    return;
                }
                target = lockedVolumeTarget;
            }
            if (current != target) {
                setStreamVolumeSafe(target);
                if (fromObserver && volumeKeyLocked) {
                    showVolumeLockedTip();
                }
            }
        } catch (Exception ignored) {
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        boolean fromBoot = intent != null && intent.getBooleanExtra(EXTRA_FROM_BOOT, false);
        if (fromBoot) {
            startedFromBoot = true;
        } else if (intent != null && initialized && startId > 1) {
            // 已在运行时再次点击桌面图标：直接展开面板
            showPanel();
        }
        return START_STICKY;
    }

    private void startForegroundNotification() {
        String channelId = "store_timer_floating_channel";
        Intent open = new Intent(this, MainActivity.class);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent pi = PendingIntent.getActivity(this, 0, open, piFlags);
        Notification notification;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                channelId, "门店效期计时器悬浮球", NotificationManager.IMPORTANCE_LOW
            );
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) manager.createNotificationChannel(channel);
            notification = new Notification.Builder(this, channelId)
                .setContentTitle("门店效期计时器运行中")
                .setContentText("点击屏幕悬浮球可展开或收起面板")
                .setSmallIcon(android.R.drawable.ic_menu_recent_history)
                .setContentIntent(pi)
                .setOngoing(true)
                .build();
        } else {
            notification = new Notification.Builder(this)
                .setContentTitle("门店效期计时器运行中")
                .setContentText("点击屏幕悬浮球可展开或收起面板")
                .setSmallIcon(android.R.drawable.ic_menu_recent_history)
                .setContentIntent(pi)
                .setOngoing(true)
                .setPriority(Notification.PRIORITY_LOW)
                .build();
        }
        try {
            startForeground(1, notification);
        } catch (Exception ignored) {
        }
    }

    private int dp(int value) {
        return (int) (value * getResources().getDisplayMetrics().density + 0.5f);
    }

    private int getOverlayType() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            : WindowManager.LayoutParams.TYPE_PHONE;
    }

    // ===================== 悬浮球 =====================

    private void initFloatingBall() {
        ballContainer = new FrameLayout(this);
        ballContainer.setClipChildren(false);

        TextView ball = new TextView(this);
        ball.setTextColor(Color.WHITE);
        ball.setTextSize(12f);
        ball.setTypeface(Typeface.DEFAULT_BOLD);
        ball.setGravity(Gravity.CENTER);
        ball.setSingleLine(true);
        ball.setElevation(dp(6));
        ballBg = new GradientDrawable();
        ballBg.setShape(GradientDrawable.OVAL);
        ball.setBackground(ballBg);
        floatingBall = ball;

        int inner = Math.round(dp(54) * (currentBallScalePercent / 100f));
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(inner, inner);
        lp.gravity = Gravity.CENTER;
        ballContainer.addView(ball, lp);

        applyBallState("效期", MODE_IDLE);

        // 外层窗口比球大一圈，给缩放跳动留出空间，避免被裁切
        int winSize = Math.round(inner * 1.24f);
        ballParams = new WindowManager.LayoutParams(
            winSize, winSize, getOverlayType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
            PixelFormat.TRANSLUCENT
        );
        ballParams.gravity = Gravity.TOP | Gravity.END;
        ballParams.x = dp(10);
        ballParams.y = dp(180);

        ballContainer.setOnTouchListener(new View.OnTouchListener() {
            private int initialX, initialY;
            private float initialTouchX, initialTouchY;
            private long touchStartTime;
            private boolean moved;

            @Override
            public boolean onTouch(View v, MotionEvent event) {
                switch (event.getAction()) {
                    case MotionEvent.ACTION_DOWN:
                        initialX = ballParams.x;
                        initialY = ballParams.y;
                        initialTouchX = event.getRawX();
                        initialTouchY = event.getRawY();
                        touchStartTime = System.currentTimeMillis();
                        moved = false;
                        return true;
                    case MotionEvent.ACTION_MOVE:
                        float mx = event.getRawX() - initialTouchX;
                        float my = event.getRawY() - initialTouchY;
                        if (Math.abs(mx) > dp(6) || Math.abs(my) > dp(6)) moved = true;
                        if (moved) {
                            DisplayMetrics dm = getResources().getDisplayMetrics();
                            int maxX = Math.max(0, dm.widthPixels - ballParams.width);
                            int maxY = Math.max(0, dm.heightPixels - ballParams.height);
                            int nx = initialX - (int) mx;
                            int ny = initialY + (int) my;
                            ballParams.x = Math.max(0, Math.min(maxX, nx));
                            ballParams.y = Math.max(0, Math.min(maxY, ny));
                            try {
                                windowManager.updateViewLayout(ballContainer, ballParams);
                            } catch (Exception ignored) {
                            }
                        }
                        return true;
                    case MotionEvent.ACTION_UP:
                        if (!moved && (System.currentTimeMillis() - touchStartTime) < 500) {
                            togglePanel();
                        }
                        return true;
                    default:
                        return false;
                }
            }
        });

        windowManager.addView(ballContainer, ballParams);
    }

    private void updateBallTextSize() {
        if (floatingBall == null) return;
        float ratio = currentBallScalePercent / 100f;
        float baseSp = (currentBallText != null && currentBallText.length() >= 4) ? 11.2f : 12f;
        floatingBall.setTextSize(baseSp * ratio);
    }

    private void applyBallScale(int percent) {
        int clamped = Math.max(70, Math.min(150, percent));
        currentBallScalePercent = clamped;
        if (floatingBall == null || ballContainer == null || ballParams == null || windowManager == null) {
            return;
        }
        float ratio = clamped / 100f;
        int ballSize = Math.round(dp(54) * ratio);
        int winSize = Math.round(ballSize * 1.24f);

        FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) floatingBall.getLayoutParams();
        if (lp != null) {
            lp.width = ballSize;
            lp.height = ballSize;
            floatingBall.setLayoutParams(lp);
        }
        updateBallTextSize();

        ballParams.width = winSize;
        ballParams.height = winSize;
        DisplayMetrics dm = getResources().getDisplayMetrics();
        int maxX = Math.max(0, dm.widthPixels - winSize);
        int maxY = Math.max(0, dm.heightPixels - winSize);
        ballParams.x = Math.max(0, Math.min(maxX, ballParams.x));
        ballParams.y = Math.max(0, Math.min(maxY, ballParams.y));
        try {
            windowManager.updateViewLayout(ballContainer, ballParams);
        } catch (Exception ignored) {
        }
    }

    private void applyBallState(String text, String mode) {
        if (floatingBall == null) return;
        if (text == null) text = "";
        if (mode == null) mode = MODE_IDLE;
        if (!text.equals(currentBallText)) {
            currentBallText = text;
            floatingBall.setText(text);
            updateBallTextSize();
        }
        if (mode.equals(currentBallMode)) return;
        currentBallMode = mode;

        if (MODE_ALERT.equals(mode)) {
            startAlertAnimation();
            return;
        }
        stopAlertAnimation();
        if (MODE_BREW.equals(mode)) {
            setBallColors("#0369A1", "#BAE6FD");
        } else if (MODE_NEAR.equals(mode)) {
            setBallColors("#D97706", "#FEF3C7");
        } else if (MODE_CLOSED.equals(mode)) {
            setBallColors("#334155", "#CBD5E1");
        } else {
            setBallColors("#0F766E", "#CCFBF1");
        }
    }

    private void setBallColors(String bgHex, String strokeHex) {
        ballBg.setColor(Color.parseColor(bgHex));
        ballBg.setStroke(dp(2), Color.parseColor(strokeHex));
        floatingBall.invalidate();
    }

    private void startAlertAnimation() {
        if (alertAnimator != null && alertAnimator.isRunning()) return;
        final int bgFrom = Color.parseColor("#991B1B");
        final int bgTo = Color.parseColor("#FF2D2D");
        final int stFrom = Color.parseColor("#FCA5A5");
        final int stTo = Color.parseColor("#FFFFFF");
        final int strokeMin = dp(2);
        final int strokeMax = dp(4);
        alertAnimator = ValueAnimator.ofFloat(0f, 1f);
        alertAnimator.setDuration(300);
        alertAnimator.setRepeatCount(ValueAnimator.INFINITE);
        alertAnimator.setRepeatMode(ValueAnimator.REVERSE);
        alertAnimator.setInterpolator(new LinearInterpolator());
        alertAnimator.addUpdateListener(new ValueAnimator.AnimatorUpdateListener() {
            @Override
            public void onAnimationUpdate(ValueAnimator animation) {
                float f = (Float) animation.getAnimatedValue();
                ballBg.setColor((Integer) argbEvaluator.evaluate(f, bgFrom, bgTo));
                ballBg.setStroke(strokeMin + (int) ((strokeMax - strokeMin) * f),
                    (Integer) argbEvaluator.evaluate(f, stFrom, stTo));
                float s = 1f + 0.12f * f;
                floatingBall.setScaleX(s);
                floatingBall.setScaleY(s);
                floatingBall.invalidate();
            }
        });
        alertAnimator.start();
    }

    private void stopAlertAnimation() {
        if (alertAnimator != null) {
            alertAnimator.cancel();
            alertAnimator = null;
        }
        if (floatingBall != null) {
            floatingBall.setScaleX(1f);
            floatingBall.setScaleY(1f);
        }
    }

    // ===================== 面板 =====================

    private void initPanelView() {
        DisplayMetrics dm = getResources().getDisplayMetrics();
        int width = Math.min(dp(420), (int) (dm.widthPixels * 0.94));
        int height = Math.min(dp(640), (int) (dm.heightPixels * 0.88));

        PanelContainer container = new PanelContainer(this);
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(18));
        bg.setColor(Color.parseColor("#EDF2F0"));
        bg.setStroke(dp(1), Color.parseColor("#D0DDD8"));
        container.setBackground(bg);
        container.setPadding(dp(2), dp(2), dp(2), dp(2));

        webView = new WebView(this);
        webView.setBackgroundColor(Color.TRANSPARENT);
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setTextZoom(100);
        webView.setWebViewClient(new WebViewClient());
        webView.setWebChromeClient(new WebChromeClient());
        webView.addJavascriptInterface(new JsBridge(), "AndroidBridge");
        webView.loadUrl("file:///android_asset/index.html");
        webView.onResume();
        webView.resumeTimers();

        container.addView(webView, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
        ));

        panelView = container;
        panelView.setVisibility(View.GONE);
        panelParams = new WindowManager.LayoutParams(
            width, height, getOverlayType(),
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE,
            PixelFormat.TRANSLUCENT
        );
        panelParams.gravity = Gravity.CENTER;
        panelParams.softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_PAN;
        windowManager.addView(panelView, panelParams);
    }

    private void togglePanel() {
        if (isPanelShowing) {
            if (panelLocked) {
                Toast.makeText(getApplicationContext(), "存在最终通牒物料，请确认废弃处理后再收起", Toast.LENGTH_SHORT).show();
                return;
            }
            hidePanel();
        } else {
            showPanel();
        }
    }

    private void showPanel() {
        if (panelView == null) return;
        panelShownAt = SystemClock.uptimeMillis();
        brewPanelEpoch = ++panelSequence;
        traceBrew("panel-show epoch=" + brewPanelEpoch);
        panelView.setVisibility(View.VISIBLE);
        panelParams.flags = WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL;
        try {
            windowManager.updateViewLayout(panelView, panelParams);
        } catch (Exception ignored) {
        }
        isPanelShowing = true;
        if (webView != null) {
            webView.onResume();
            webView.resumeTimers();
            webView.evaluateJavascript("window.onPanelShown&&window.onPanelShown()", null);
        }
    }

    private void hidePanel() {
        if (panelView == null) return;
        if (panelLocked) {
            Toast.makeText(getApplicationContext(), "存在最终通牒物料，请确认废弃处理后再收起", Toast.LENGTH_SHORT).show();
            return;
        }
        brewPanelEpoch = -1;
        traceBrew("panel-hide");
        panelView.setVisibility(View.GONE);
        panelParams.flags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE;
        try {
            windowManager.updateViewLayout(panelView, panelParams);
        } catch (Exception ignored) {
        }
        isPanelShowing = false;
        if (webView != null) {
            try {
                webView.evaluateJavascript("window.onPanelHidden&&window.onPanelHidden()", null);
            } catch (Exception ignored) {
            }
        }
        // 注意：不调用 webView.onPause()/pauseTimers()，保证后台持续计时与响铃
    }

    // ===================== 音频 =====================

    // 单通道语音。voiceToken 在两段语音交接时仍有效，避免看门狗抢先重响。
    private String voiceToken = "";
    private MediaPlayer voicePlayer;
    private ToneGenerator fallbackTone;

    private String voiceAsset(String key) {
        switch (key) {
            case "jasmine_brew_done":
            case "blacktea_brew_done":
            case "generic_brew_done":
            case "short_expiry_today":
            case "short_expiry_overdue":
            case "generic_expiry_alert":
            case "pearl_prepare":
            case "pearl_discard":
                return "audio/" + key + ".mp3";
            default:
                throw new IllegalArgumentException("Unknown voice key");
        }
    }

    private final Runnable voiceTimeout = new Runnable() {
        @Override public void run() {
            Log.w("TimerVoice", "Playback timeout: " + voiceToken);
            finishVoice(false);
        }
    };

    private final Runnable voiceHandoffTimeout = new Runnable() {
        @Override public void run() {
            // 页面异常或回调丢失时不能长期压住原有铃声。
            Log.w("TimerVoice", "Queue callback timeout: " + voiceToken);
            clearVoice();
            if (alarmActive) alarmWatchdog();
            else restoreVolume();
        }
    };

    private void releaseVoicePlayer() {
        mainHandler.removeCallbacks(voiceTimeout);
        MediaPlayer old = voicePlayer;
        voicePlayer = null;
        if (old != null) {
            try { old.release(); } catch (Exception e) { Log.w("TimerVoice", "Release failed", e); }
        }
    }

    private void clearVoice() {
        if (voicePlayer != null) traceBrew("voice-end interrupted " + voiceToken);
        mainHandler.removeCallbacks(voiceHandoffTimeout);
        releaseVoicePlayer();
        voiceToken = "";
    }

    private void finishVoice(boolean success) {
        traceBrew("voice-end success=" + success + " " + voiceToken);
        releaseVoicePlayer();
        mainHandler.postDelayed(voiceHandoffTimeout, 1500);
        try {
            if (webView != null) {
                webView.evaluateJavascript("window.onVoiceFinished && window.onVoiceFinished("
                    + JSONObject.quote(voiceToken) + "," + success + ")", null);
            }
        } catch (Exception e) {
            Log.w("TimerVoice", "Queue callback failed", e);
        }
    }

    private void setVoiceInternal(String token, String key, final long deadline, boolean alarmNeeded) {
        if (!initialized) return;
        if (!voiceToken.isEmpty() && voiceToken.equals(token)) return;
        if (previewing && token.isEmpty()) return;
        cancelPreview();
        boolean wasBusy = !voiceToken.isEmpty();
        clearVoice();
        if (!alarmNeeded && alarmActive) stopAlarmInternal();
        if (token.isEmpty()) {
            if (wasBusy && alarmActive) alarmWatchdog();
            if (!alarmActive) restoreVolume();
            return;
        }

        voiceToken = token;
        releasePlayer();
        stopFallbackTone();
        raiseVolumeForAlarm();
        try (AssetFileDescriptor afd = getAssets().openFd(voiceAsset(key))) {
            final MediaPlayer mp = new MediaPlayer();
            voicePlayer = mp;
            mp.setAudioStreamType(AudioManager.STREAM_MUSIC);
            mp.setDataSource(afd.getFileDescriptor(), afd.getStartOffset(), afd.getLength());
            mp.setOnPreparedListener(new MediaPlayer.OnPreparedListener() {
                @Override public void onPrepared(MediaPlayer player) {
                    if (player != voicePlayer) return;
                    if (deadline > 0 && System.currentTimeMillis() >= deadline) {
                        finishVoice(false);
                        return;
                    }
                    try {
                        player.start();
                        traceBrew("voice-start " + voiceToken);
                    } catch (Exception e) {
                        Log.w("TimerVoice", "Start failed: " + voiceToken, e);
                        finishVoice(false);
                    }
                }
            });
            mp.setOnCompletionListener(new MediaPlayer.OnCompletionListener() {
                @Override public void onCompletion(MediaPlayer player) {
                    if (player == voicePlayer) finishVoice(true);
                }
            });
            mp.setOnErrorListener(new MediaPlayer.OnErrorListener() {
                @Override public boolean onError(MediaPlayer player, int what, int extra) {
                    if (player == voicePlayer) {
                        Log.w("TimerVoice", "Decode failed: " + voiceToken + " " + what + "/" + extra);
                        finishVoice(false);
                    }
                    return true;
                }
            });
            mainHandler.postDelayed(voiceTimeout, 12000);
            mp.prepareAsync();
        } catch (Exception e) {
            Log.w("TimerVoice", "Cannot play " + token, e);
            finishVoice(false);
        }
    }

    private String resolveAudioAsset(String key) {
        if ("kalimba".equals(key)) return "audio/ring_kalimba.wav";
        if ("celesta".equals(key)) return "audio/ring_celesta.wav";
        return "audio/ring_default.mp3";
    }

    /** 创建并开始播放；loop=true 时为真·无限循环 */
    private boolean startPlayer(String key, final boolean loop) {
        releasePlayer();
        AssetFileDescriptor afd = null;
        try {
            afd = getAssets().openFd(previewVoice ? voiceAsset("generic_brew_done") : resolveAudioAsset(key));
            final MediaPlayer mp = new MediaPlayer();
            mediaPlayer = mp;
            mp.setAudioStreamType(AudioManager.STREAM_MUSIC);
            mp.setVolume(1.0f, 1.0f);
            mp.setDataSource(afd.getFileDescriptor(), afd.getStartOffset(), afd.getLength());
            mp.setLooping(loop);
            if (loop) {
                // Android 5.1.1 上 setLooping(true) 偶发只播一遍：播完手动回到开头继续播
                mp.setOnCompletionListener(new MediaPlayer.OnCompletionListener() {
                    @Override
                    public void onCompletion(MediaPlayer player) {
                        if (!alarmActive || player != mediaPlayer) return;
                        try {
                            player.seekTo(0);
                            player.start();
                        } catch (Exception e) {
                            restartAlarmLater();
                        }
                    }
                });
                mp.setOnErrorListener(new MediaPlayer.OnErrorListener() {
                    @Override
                    public boolean onError(MediaPlayer player, int what, int extra) {
                        if (alarmActive && player == mediaPlayer) restartAlarmLater();
                        return true;
                    }
                });
            } else {
                mp.setOnCompletionListener(new MediaPlayer.OnCompletionListener() {
                    @Override
                    public void onCompletion(MediaPlayer player) {
                        if (player == mediaPlayer) endPreview();
                    }
                });
                mp.setOnErrorListener(new MediaPlayer.OnErrorListener() {
                    @Override public boolean onError(MediaPlayer player, int what, int extra) {
                        if (player == mediaPlayer) endPreview();
                        return true;
                    }
                });
            }
            mp.prepare();
            mp.start();
            return true;
        } catch (Exception e) {
            releasePlayer();
            return false;
        } finally {
            if (afd != null) {
                try { afd.close(); } catch (Exception ignored) {}
            }
        }
    }

    private void releasePlayer() {
        MediaPlayer mp = mediaPlayer;
        mediaPlayer = null;
        if (mp != null) {
            try {
                mp.setOnCompletionListener(null);
                mp.setOnErrorListener(null);
                if (mp.isPlaying()) mp.stop();
            } catch (Exception ignored) {
            }
            try { mp.release(); } catch (Exception ignored) {}
        }
    }

    private void restartAlarmLater() {
        mainHandler.postDelayed(new Runnable() {
            @Override
            public void run() {
                if (alarmActive && voiceToken.isEmpty()) startPlayer(alarmRingKey, true);
            }
        }, 300);
    }

    /** 仅在没有语音占用通道时维持未确认的循环铃声。 */
    private void alarmWatchdog() {
        if (!alarmActive || !voiceToken.isEmpty()) return;
        if (mediaPlayer == null) {
            raiseVolumeForAlarm();
            if (!startPlayer(alarmRingKey, true)) playToneFallback();
            return;
        }
        try {
            if (!mediaPlayer.isPlaying()) {
                mediaPlayer.seekTo(0);
                mediaPlayer.start();
            }
        } catch (Exception e) {
            startPlayer(alarmRingKey, true);
        }
    }

    private void playToneFallback() {
        long now = System.currentTimeMillis();
        if (now - lastToneFallbackAt < 2000) return;
        lastToneFallbackAt = now;
        try {
            stopFallbackTone();
            fallbackTone = new ToneGenerator(AudioManager.STREAM_MUSIC, 100);
            fallbackTone.startTone(ToneGenerator.TONE_CDMA_ALERT_CALL_GUARD, 1500);
        } catch (Exception ignored) {
        }
    }

    private void stopFallbackTone() {
        if (fallbackTone == null) return;
        try { fallbackTone.release(); } catch (Exception ignored) {}
        fallbackTone = null;
    }

    private void raiseVolumeForAlarm() {
        if (audioManager == null) return;
        try {
            if (savedVolume < 0) {
                savedVolume = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC);
            }
            setStreamVolumeSafe(calcAlarmTargetVolume());
        } catch (Exception ignored) {
        }
    }

    private void restoreVolume() {
        if (audioManager == null || savedVolume < 0) return;
        int restore = savedVolume;
        savedVolume = -1;
        lockedVolumeTarget = restore;
        setStreamVolumeSafe(restore);
    }

    private void playAlarmInternal(String key, String toastMsg) {
        if (!initialized) return;
        if (key == null || key.length() == 0) key = "default";
        cancelPreview();
        boolean alreadyRinging = alarmActive && key.equals(alarmRingKey) && mediaPlayer != null;
        alarmActive = true;
        alarmRingKey = key;
        raiseVolumeForAlarm();
        if (!alreadyRinging && voiceToken.isEmpty()) {
            if (!startPlayer(key, true)) playToneFallback();
        }
        if (toastMsg != null && toastMsg.length() > 0) {
            Toast.makeText(getApplicationContext(), toastMsg, Toast.LENGTH_LONG).show();
        }
    }

    private void stopAlarmInternal() {
        cancelPreview();
        alarmActive = false;
        releasePlayer();
        stopFallbackTone();
        if (voiceToken.isEmpty()) restoreVolume();
    }

    // 正式提醒接管试听时沿用最早保存的系统音量。
    private void cancelPreview() {
        if (!previewing) return;
        mainHandler.removeCallbacks(previewTimeout);
        previewing = previewVoice = false;
        releasePlayer();
    }

    private void endPreview() {
        if (!previewing) return;
        cancelPreview();
        restoreVolume();
    }

    private void previewInternal(String key, boolean voice) {
        if (!initialized || alarmActive || !voiceToken.isEmpty()) return;
        cancelPreview();
        previewing = true;
        previewVoice = voice;
        raiseVolumeForAlarm();
        mainHandler.postDelayed(previewTimeout, 15000);
        if (!startPlayer(key, false)) endPreview();
    }

    // ===================== JS 桥 =====================

    private int readBootCount() {
        SharedPreferences sp = getSharedPreferences(BootReceiver.PREFS, Context.MODE_PRIVATE);
        return sp.getInt(BootReceiver.KEY_BOOT_COUNT, 0);
    }

    public class JsBridge {
        @JavascriptInterface
        public int brewPanelEpoch() {
            return brewPanelEpoch;
        }

        @JavascriptInterface
        public void brewTrace(String event) {
            traceBrew(event);
        }

        @JavascriptInterface
        public void closePanel() {
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    hidePanel();
                }
            });
        }

        @JavascriptInterface
        public void openPanel() {
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    showPanel();
                }
            });
        }

        @JavascriptInterface
        public void setPanelLocked(final boolean locked) {
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    panelLocked = locked;
                    if (locked) {
                        showPanel();
                    }
                }
            });
        }

        @JavascriptInterface
        public void setVoice(final String token, final String key, final long deadline,
                             final boolean alarmNeeded) {
            mainHandler.post(new Runnable() {
                @Override public void run() {
                    setVoiceInternal(token, key, deadline, alarmNeeded);
                }
            });
        }

        @JavascriptInterface
        public void playAlarm(final String msg, final String ringKey) {
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    playAlarmInternal(ringKey, msg);
                }
            });
        }

        @JavascriptInterface
        public void previewVoice() {
            mainHandler.post(new Runnable() {
                @Override public void run() { previewInternal("", true); }
            });
        }

        @JavascriptInterface
        public void setVoiceVolume(final int percent) {
            mainHandler.post(new Runnable() {
                @Override public void run() {
                    voiceVolumePercent = Math.max(50, Math.min(100, percent));
                    if (!voiceToken.isEmpty() || previewVoice) setStreamVolumeSafe(calcAlarmTargetVolume());
                }
            });
        }

        @JavascriptInterface
        public void previewRingtone(final String ringKey) {
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    previewInternal(ringKey, false);
                }
            });
        }

        @JavascriptInterface
        public void stopPreview() {
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    endPreview();
                }
            });
        }

        @JavascriptInterface
        public void stopAlarm() {
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    stopAlarmInternal();
                }
            });
        }

        @JavascriptInterface
        public void setAlarmVolume(final int percent) {
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    int clamped = Math.max(50, Math.min(100, percent));
                    alarmVolumePercent = clamped;
                    if (previewing || alarmActive || !voiceToken.isEmpty()) {
                        setStreamVolumeSafe(calcAlarmTargetVolume());
                    }
                }
            });
        }

        @JavascriptInterface
        public void setVolumeLock(final boolean locked) {
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    volumeKeyLocked = locked;
                    if (locked && audioManager != null && !alarmActive && voiceToken.isEmpty()) {
                        try {
                            lockedVolumeTarget = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC);
                        } catch (Exception ignored) {
                        }
                    } else if (!locked) {
                        lockedVolumeTarget = -1;
                    }
                }
            });
        }

        @JavascriptInterface
        public void updateBall(final String text, final String mode) {
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    applyBallState(text, mode);
                }
            });
        }

        @JavascriptInterface
        public void setBallScale(final int percent) {
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    applyBallScale(percent);
                }
            });
        }

        @JavascriptInterface
        public void exitApp() {
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    exitAppInternal();
                }
            });
        }

        @JavascriptInterface
        public void showToast(final String msg) {
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    Toast.makeText(getApplicationContext(), msg, Toast.LENGTH_SHORT).show();
                }
            });
        }

        /** 本次服务启动标识（每次服务进程启动都会变化） */
        @JavascriptInterface
        public String getServiceStartId() {
            return String.valueOf(serviceStartId);
        }

        /** 设备开机计数（BootReceiver 每次开机 +1） */
        @JavascriptInterface
        public int getBootCount() {
            return readBootCount();
        }

        @JavascriptInterface
        public boolean isStartedFromBoot() {
            return startedFromBoot;
        }

        @JavascriptInterface
        public String getAppVersion() {
            return "1.4.1";
        }
    }

    private void cleanupWindowsAndResources() {
        unregisterVolumeObserver();
        if (mainHandler != null) mainHandler.removeCallbacksAndMessages(null);
        stopAlertAnimation();
        clearVoice();
        stopAlarmInternal();
        panelLocked = false;
        if (ballContainer != null) {
            try { windowManager.removeView(ballContainer); } catch (Exception ignored) {}
            ballContainer = null;
            floatingBall = null;
        }
        if (panelView != null) {
            try { windowManager.removeView(panelView); } catch (Exception ignored) {}
            panelView = null;
        }
        if (webView != null) {
            WebView wv = webView;
            webView = null;
            try { wv.destroy(); } catch (Exception ignored) {}
        }
        initialized = false;
        isPanelShowing = false;
    }

    private void exitAppInternal() {
        cleanupWindowsAndResources();
        try {
            stopForeground(true);
        } catch (Exception ignored) {
        }
        stopSelf();
    }

    @Override
    public void onDestroy() {
        cleanupWindowsAndResources();
        super.onDestroy();
    }
}
