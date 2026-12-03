package com.pitstop.gnss;

import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothSocket;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.location.Criteria;
import android.location.Location;
import android.location.LocationManager;
import android.location.provider.ProviderProperties;
import android.media.AudioManager;
import android.media.ToneGenerator;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.Process;
import android.os.SystemClock;
import androidx.core.app.NotificationCompat;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

public class GnssForegroundService extends Service {
    public static final String ACTION_START = "com.pitstop.gnss.action.START";
    public static final String ACTION_STOP = "com.pitstop.gnss.action.STOP";
    public static final String EXTRA_ADDRESS = "address";
    public static final String EXTRA_STATIC_HOLD = "staticHoldEnabled";
    public static final String EXTRA_ODOMETER_FACTOR = "odometerFactor";
    public static final String EXTRA_SOUND_ALERT = "soundAlertEnabled";

    private static final String CHANNEL_ID = "pitstop_gnss_channel";
    private static final int NOTIFICATION_ID = 1042;
    private static final UUID SPP_UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");
    private static final double KNOTS_TO_MPS = 0.514444444;
    private static final double STATIC_HOLD_THRESHOLD_KMH = 0.4;
    private static final long WATCHDOG_TIMEOUT_MS = 500L;
    private static final long SIGNAL_ALARM_TIMEOUT_MS = 1500L;
    private static final long ALARM_COOLDOWN_MS = 2500L;

    public interface TelemetryBridgeListener {
        void onNmeaLine(String sentence, long timestampMs);
        void onConnectionState(String state, String reason);
        void onConnectResult(boolean connected, String deviceName, String errorMessage);
    }

    private static volatile TelemetryBridgeListener bridgeListener;
    private static volatile GnssForegroundService activeInstance;

    public static void setBridgeListener(TelemetryBridgeListener listener) {
        bridgeListener = listener;
    }

    public static void updateLiveOptions(boolean staticHold, double odometerFactor, boolean soundAlert) {
        GnssForegroundService svc = activeInstance;
        if (svc != null) {
            svc.staticHoldEnabled = staticHold;
            svc.odometerFactor = odometerFactor;
            svc.soundAlertEnabled = soundAlert;
        }
    }

    private final AtomicBoolean isRunning = new AtomicBoolean(false);
    private final AtomicBoolean shouldMaintainConnection = new AtomicBoolean(false);
    private final AtomicBoolean isReconnecting = new AtomicBoolean(false);

    private volatile String activeDeviceAddress = null;
    private volatile String activeDeviceName = "Receptor GNSS";
    private volatile long lastPacketTimeMs = 0L;
    private volatile long lastAlarmTimeMs = 0L;
    private volatile boolean hadValidFix = false;

    private BluetoothSocket btSocket;
    private Thread readerThread;
    private ScheduledExecutorService watchdogExecutor;
    private PowerManager.WakeLock wakeLock;
    private ToneGenerator toneGenerator;

    // 64-bit double precision GNSS state
    private volatile double lastLat = Double.NaN;
    private volatile double lastLon = Double.NaN;
    private volatile double lastAltMsl = 0.0;
    private volatile double lastGeoidSep = 0.0;
    private volatile double lastSpeedMps = 0.0;
    private volatile double lastBearing = 0.0;
    private volatile double lastHdop = 1.0;
    private volatile double lastVdop = 1.2;
    private volatile int lastFixQuality = 0;

    private volatile boolean staticHoldEnabled = true;
    private volatile double odometerFactor = 1.0;
    private volatile boolean soundAlertEnabled = true;
    private volatile boolean hasStableFix = false;
    private volatile double stableLat = Double.NaN;
    private volatile double stableLon = Double.NaN;
    private volatile double stableEllipsoidalAlt = 0.0;

    @Override
    public void onCreate() {
        super.onCreate();
        activeInstance = this;
        createNotificationChannel();
        try {
            toneGenerator = new ToneGenerator(AudioManager.STREAM_ALARM, 90);
        } catch (Exception ignored) {
            toneGenerator = null;
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) {
            return START_NOT_STICKY;
        }

        String action = intent.getAction();
        if (ACTION_STOP.equals(action)) {
            shouldMaintainConnection.set(false);
            activeDeviceAddress = null;
            disconnectInternal(true);
            emitState("disconnected", "user_requested");
            stopForegroundCompat();
            stopSelf();
            return START_NOT_STICKY;
        }

        if (ACTION_START.equals(action)) {
            String address = intent.getStringExtra(EXTRA_ADDRESS);
            staticHoldEnabled = intent.getBooleanExtra(EXTRA_STATIC_HOLD, true);
            odometerFactor = intent.getDoubleExtra(EXTRA_ODOMETER_FACTOR, 1.0);
            soundAlertEnabled = intent.getBooleanExtra(EXTRA_SOUND_ALERT, true);

            startForegroundCompat("Conectando ao receptor GNSS...", "PitStop GNSS Pro Ativo");
            if (address != null && !address.isEmpty()) {
                startConnectionAsync(address);
            }
        }

        return START_STICKY;
    }

    private void startForegroundCompat(String contentText, String title) {
        Notification notification = buildNotification(title, contentText);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
    }

    private void stopForegroundCompat() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } else {
            stopForeground(true);
        }
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "PitStop GNSS Pro 10 Hz",
                NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Mantém Bluetooth SPP e Mock Location 10 Hz ativos em segundo plano.");
            channel.setShowBadge(false);
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) {
                nm.createNotificationChannel(channel);
            }
        }
    }

    private Notification buildNotification(String title, String contentText) {
        Intent launchIntent = getPackageManager().getLaunchIntentForPackage(getPackageName());
        PendingIntent pendingIntent = null;
        if (launchIntent != null) {
            int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                ? PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT
                : PendingIntent.FLAG_UPDATE_CURRENT;
            pendingIntent = PendingIntent.getActivity(this, 0, launchIntent, flags);
        }

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle(title)
            .setContentText(contentText)
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_LOW);

        if (pendingIntent != null) {
            builder.setContentIntent(pendingIntent);
        }
        return builder.build();
    }

    private void updateNotificationText(String title, String text) {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            nm.notify(NOTIFICATION_ID, buildNotification(title, text));
        }
    }

    @SuppressLint("MissingPermission")
    private void startConnectionAsync(String address) {
        disconnectInternal(true);
        BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
        if (adapter == null) {
            emitConnectResult(false, "", "Bluetooth indisponível neste dispositivo.");
            stopForegroundCompat();
            stopSelf();
            return;
        }

        activeDeviceAddress = address;
        shouldMaintainConnection.set(true);
        hadValidFix = false;

        new Thread(() -> {
            try {
                acquireRallyWakeLock();
                openSppSocketAndStartLoop(adapter, address);

                BluetoothDevice device = adapter.getRemoteDevice(address);
                activeDeviceName = device.getName() != null ? device.getName() : address;

                updateNotificationText(
                    "PitStop GNSS Pro · " + activeDeviceName,
                    "Provedor 10 Hz ativo (WakeLock + Mock Location)"
                );
                startWatchdog();
                emitState("connected", "spp_ready");
                emitConnectResult(true, activeDeviceName, null);
            } catch (Exception e) {
                shouldMaintainConnection.set(false);
                disconnectInternal(true);
                emitConnectResult(false, "", "Falha ao conectar Bluetooth SPP: " + e.getMessage());
                stopForegroundCompat();
                stopSelf();
            }
        }, "PitStop-FGS-Connect").start();
    }

    @SuppressLint("MissingPermission")
    private void openSppSocketAndStartLoop(BluetoothAdapter adapter, String address) throws Exception {
        adapter.cancelDiscovery();
        BluetoothDevice device = adapter.getRemoteDevice(address);
        btSocket = device.createRfcommSocketToServiceRecord(SPP_UUID);
        btSocket.connect();

        enableMockProviders();
        hasStableFix = false;
        lastPacketTimeMs = System.currentTimeMillis();
        isRunning.set(true);
        startNmeaReaderLoop();
    }

    private void startNmeaReaderLoop() {
        readerThread = new Thread(() -> {
            Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO);
            try (BufferedReader reader = new BufferedReader(
                new InputStreamReader(btSocket.getInputStream(), StandardCharsets.US_ASCII),
                4096
            )) {
                String line;
                while (isRunning.get() && (line = reader.readLine()) != null) {
                    String trimmed = line.trim();
                    if (!trimmed.startsWith("$")) continue;

                    long now = System.currentTimeMillis();
                    lastPacketTimeMs = now;

                    TelemetryBridgeListener listener = bridgeListener;
                    if (listener != null) {
                        listener.onNmeaLine(trimmed, now);
                    }

                    parseAndInjectMock(trimmed);
                }
            } catch (Exception ignored) {
            } finally {
                isRunning.set(false);
            }
        }, "PitStop-FGS-NMEA-10Hz");
        readerThread.setPriority(Thread.MAX_PRIORITY);
        readerThread.start();
    }

    private void startWatchdog() {
        stopWatchdog();
        watchdogExecutor = Executors.newSingleThreadScheduledExecutor();
        watchdogExecutor.scheduleWithFixedDelay(() -> {
            if (!shouldMaintainConnection.get() || activeDeviceAddress == null) return;

            long now = System.currentTimeMillis();
            long elapsed = now - lastPacketTimeMs;

            // Safety alarm if signal drops > 1.5s while connected
            if (soundAlertEnabled && lastPacketTimeMs > 0 && elapsed > SIGNAL_ALARM_TIMEOUT_MS) {
                playSafetyAlarmBeep(now);
            }

            if (isReconnecting.get()) return;
            if (!isRunning.get() || elapsed > WATCHDOG_TIMEOUT_MS) {
                triggerAutoReconnect();
            }
        }, 250, 150, TimeUnit.MILLISECONDS);
    }

    private void stopWatchdog() {
        if (watchdogExecutor != null) {
            watchdogExecutor.shutdownNow();
            watchdogExecutor = null;
        }
    }

    private void playSafetyAlarmBeep(long nowMs) {
        if (nowMs - lastAlarmTimeMs < ALARM_COOLDOWN_MS) return;
        lastAlarmTimeMs = nowMs;
        if (toneGenerator != null) {
            try {
                toneGenerator.startTone(ToneGenerator.TONE_PROP_BEEP2, 240);
            } catch (Exception ignored) {}
        }
    }

    @SuppressLint("MissingPermission")
    private void triggerAutoReconnect() {
        if (!isReconnecting.compareAndSet(false, true)) return;

        new Thread(() -> {
            try {
                emitState("reconnecting", "watchdog_500ms");
                closeSocketOnly();

                BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
                if (adapter != null && shouldMaintainConnection.get() && activeDeviceAddress != null) {
                    openSppSocketAndStartLoop(adapter, activeDeviceAddress);
                    emitState("connected", "watchdog_recovered");
                }
            } catch (Exception ignored) {
                // Keep lastPacketTimeMs untouched so 1.5s safety alarm fires if outage persists
            } finally {
                isReconnecting.set(false);
            }
        }, "PitStop-FGS-Reconnect").start();
    }

    private void emitState(String state, String reason) {
        TelemetryBridgeListener listener = bridgeListener;
        if (listener != null) {
            listener.onConnectionState(state, reason);
        }
    }

    private void emitConnectResult(boolean connected, String deviceName, String error) {
        TelemetryBridgeListener listener = bridgeListener;
        if (listener != null) {
            listener.onConnectResult(connected, deviceName, error);
        }
    }

    private List<String> getTargetProviders(LocationManager lm) {
        List<String> providers = new ArrayList<>();
        providers.add(LocationManager.GPS_PROVIDER);

        try {
            if (lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                providers.add(LocationManager.NETWORK_PROVIDER);
            }
        } catch (Exception ignored) {}

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            providers.add(LocationManager.FUSED_PROVIDER);
        }
        return providers;
    }

    private void enableMockProviders() {
        LocationManager lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) return;

        for (String provider : getTargetProviders(lm)) {
            try {
                try {
                    lm.removeTestProvider(provider);
                } catch (Exception ignored) {}

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    lm.addTestProvider(
                        provider,
                        false, false, false, false,
                        true, true, true,
                        ProviderProperties.POWER_USAGE_LOW,
                        ProviderProperties.ACCURACY_FINE
                    );
                } else {
                    lm.addTestProvider(
                        provider,
                        false, false, false, false,
                        true, true, true,
                        Criteria.POWER_LOW,
                        Criteria.ACCURACY_FINE
                    );
                }
                lm.setTestProviderEnabled(provider, true);
            } catch (SecurityException | IllegalArgumentException ignored) {}
        }
    }

    private void disableMockProviders() {
        LocationManager lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) return;

        List<String> allKnown = new ArrayList<>();
        allKnown.add(LocationManager.GPS_PROVIDER);
        allKnown.add(LocationManager.NETWORK_PROVIDER);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            allKnown.add(LocationManager.FUSED_PROVIDER);
        }

        for (String provider : allKnown) {
            try {
                lm.setTestProviderEnabled(provider, false);
                lm.removeTestProvider(provider);
            } catch (Exception ignored) {}
        }
    }

    private void parseAndInjectMock(String sentence) {
        int star = sentence.indexOf('*');
        String body = star > 0 ? sentence.substring(1, star) : sentence.substring(1);
        String[] parts = body.split(",", -1);
        if (parts.length < 3) return;

        String type = parts[0].length() >= 5 ? parts[0].substring(2) : "";

        if ("RMC".equals(type) && parts.length >= 9) {
            if ("A".equals(parts[2])) {
                hadValidFix = true;
                double lat = parseCoord(parts[3], parts[4]);
                double lon = parseCoord(parts[5], parts[6]);
                if (!Double.isNaN(lat) && !Double.isNaN(lon)) {
                    lastLat = lat;
                    lastLon = lon;
                }
                if (!parts[7].isEmpty()) {
                    try {
                        lastSpeedMps = Math.max(0.0, Double.parseDouble(parts[7]) * KNOTS_TO_MPS * odometerFactor);
                    } catch (NumberFormatException ignored) {}
                }
                if (!parts[8].isEmpty()) {
                    try {
                        double b = Double.parseDouble(parts[8]) % 360.0;
                        if (b < 0.0) b += 360.0;
                        lastBearing = b;
                    } catch (NumberFormatException ignored) {}
                }
                pushMockLocation();
            } else if ("V".equals(parts[2]) && hadValidFix && soundAlertEnabled) {
                playSafetyAlarmBeep(System.currentTimeMillis());
            }
        } else if ("GGA".equals(type) && parts.length >= 10) {
            if (!parts[6].isEmpty()) {
                try {
                    lastFixQuality = Integer.parseInt(parts[6]);
                    if (lastFixQuality > 0) {
                        hadValidFix = true;
                    } else if (hadValidFix && soundAlertEnabled) {
                        playSafetyAlarmBeep(System.currentTimeMillis());
                    }
                } catch (NumberFormatException ignored) {}
            }
            if (lastFixQuality > 0) {
                double lat = parseCoord(parts[2], parts[3]);
                double lon = parseCoord(parts[4], parts[5]);
                if (!Double.isNaN(lat) && !Double.isNaN(lon)) {
                    lastLat = lat;
                    lastLon = lon;
                }
                if (!parts[8].isEmpty()) {
                    try {
                        lastHdop = Double.parseDouble(parts[8]);
                    } catch (NumberFormatException ignored) {}
                }
                if (!parts[9].isEmpty()) {
                    try {
                        lastAltMsl = Double.parseDouble(parts[9]);
                    } catch (NumberFormatException ignored) {}
                }
                if (parts.length > 11 && !parts[11].isEmpty()) {
                    try {
                        lastGeoidSep = Double.parseDouble(parts[11]);
                    } catch (NumberFormatException ignored) {}
                }
                pushMockLocation();
            }
        } else if ("GSA".equals(type) && parts.length >= 18) {
            if (!parts[16].isEmpty()) {
                try {
                    lastHdop = Double.parseDouble(parts[16]);
                } catch (NumberFormatException ignored) {}
            }
            if (!parts[17].isEmpty()) {
                try {
                    lastVdop = Double.parseDouble(parts[17]);
                } catch (NumberFormatException ignored) {}
            }
        }
    }

    private void pushMockLocation() {
        if (Double.isNaN(lastLat) || Double.isNaN(lastLon)) return;
        LocationManager lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) return;

        double ellipsoidalAlt = lastAltMsl + lastGeoidSep;
        double speedKmh = lastSpeedMps * 3.6;

        double injectLat;
        double injectLon;
        double injectAlt;
        double injectSpeedMps;

        if (staticHoldEnabled && hasStableFix && speedKmh < STATIC_HOLD_THRESHOLD_KMH) {
            injectLat = stableLat;
            injectLon = stableLon;
            injectAlt = stableEllipsoidalAlt;
            injectSpeedMps = 0.0;
        } else {
            stableLat = lastLat;
            stableLon = lastLon;
            stableEllipsoidalAlt = ellipsoidalAlt;
            hasStableFix = true;

            injectLat = lastLat;
            injectLon = lastLon;
            injectAlt = ellipsoidalAlt;
            injectSpeedMps = lastSpeedMps;
        }

        double accFactor = (lastFixQuality == 2) ? 1.8 : 2.5;
        float horizontalAccuracy = (float) Math.max(0.5, lastHdop * accFactor);
        double effectiveVdop = (lastVdop > 0.0) ? lastVdop : lastHdop;
        float verticalAccuracy = (float) Math.max(0.5, effectiveVdop * 2.5);

        long nowMs = System.currentTimeMillis();
        long elapsedNanos = SystemClock.elapsedRealtimeNanos();

        for (String provider : getTargetProviders(lm)) {
            try {
                Location loc = new Location(provider);
                loc.setLatitude(injectLat);
                loc.setLongitude(injectLon);
                loc.setAltitude(injectAlt);
                loc.setSpeed((float) injectSpeedMps);
                loc.setBearing((float) lastBearing);
                loc.setAccuracy(horizontalAccuracy);
                loc.setTime(nowMs);
                loc.setElapsedRealtimeNanos(elapsedNanos);

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    loc.setBearingAccuracyDegrees(1.5f);
                    loc.setVerticalAccuracyMeters(verticalAccuracy);
                    loc.setSpeedAccuracyMetersPerSecond(0.15f);
                }

                lm.setTestProviderLocation(provider, loc);
            } catch (Exception ignored) {}
        }
    }

    private double parseCoord(String val, String hemi) {
        if (val == null || val.isEmpty() || hemi == null || hemi.isEmpty()) return Double.NaN;
        try {
            double raw = Double.parseDouble(val);
            double deg = Math.floor(raw / 100.0);
            double min = raw - (deg * 100.0);
            double dec = deg + (min / 60.0);
            if ("S".equals(hemi) || "W".equals(hemi)) dec = -dec;
            return dec;
        } catch (NumberFormatException e) {
            return Double.NaN;
        }
    }

    @SuppressLint("WakelockTimeout")
    private void acquireRallyWakeLock() {
        releaseRallyWakeLock();
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "PitStopGNSS:RallyWakeLock");
                wakeLock.setReferenceCounted(false);
                wakeLock.acquire();
            }
        } catch (Exception ignored) {}
    }

    private void releaseRallyWakeLock() {
        if (wakeLock != null) {
            try {
                if (wakeLock.isHeld()) {
                    wakeLock.release();
                }
            } catch (Exception ignored) {}
            wakeLock = null;
        }
    }

    private void closeSocketOnly() {
        isRunning.set(false);
        if (btSocket != null) {
            try {
                btSocket.close();
            } catch (Exception ignored) {}
            btSocket = null;
        }
    }

    private void disconnectInternal(boolean fullTeardown) {
        if (fullTeardown) {
            stopWatchdog();
            releaseRallyWakeLock();
        }
        closeSocketOnly();
        if (fullTeardown) {
            disableMockProviders();
        }
    }

    @Override
    public void onDestroy() {
        shouldMaintainConnection.set(false);
        disconnectInternal(true);
        if (toneGenerator != null) {
            try {
                toneGenerator.release();
            } catch (Exception ignored) {}
            toneGenerator = null;
        }
        activeInstance = null;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
