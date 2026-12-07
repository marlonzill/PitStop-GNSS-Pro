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
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.Process;
import android.os.SystemClock;
import androidx.core.app.NotificationCompat;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;

public class GnssForegroundService extends Service {
    public static final String ACTION_START = "com.pitstop.gnss.action.START";
    public static final String ACTION_STOP = "com.pitstop.gnss.action.STOP";
    public static final String EXTRA_ADDRESS = "address";
    public static final String EXTRA_ODOMETER_FACTOR = "odometerFactor";

    private static final String CHANNEL_ID = "pitstop_gnss_channel";
    private static final int NOTIFICATION_ID = 1042;
    private static final String APP_VERSION = "v2.5.1";
    private static final UUID SPP_UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");
    private static final float KNOTS_TO_MPS = 0.514444f;
    private static final byte[] KEEPALIVE_BYTES = "\r\n".getBytes(StandardCharsets.US_ASCII);

    // Kinematic sanity filter & full-queue drain safety cap
    private static final double MAX_VALID_SPEED_KMH = 260.0;
    private static final double MAX_VALID_SPEED_MPS = MAX_VALID_SPEED_KMH / 3.6;
    private static final int MAX_DRAIN_READ_LINES = 1000;

    // Anti-Sniff Keep-Alive (2000ms), Watchdog (5000ms), GSV 1Hz throttle & 250ms UI throttle
    private static final long WATCHDOG_TIMEOUT_MS = 5000L;
    private static final long BT_KEEPALIVE_INTERVAL_MS = 2000L;
    private static final long GSV_THROTTLE_MS = 1000L;
    private static final long ALARM_COOLDOWN_MS = 2500L;
    private static final long UI_EMIT_INTERVAL_MS = 250L;
    private static final int MAX_BLACKBOX_EVENTS = 150;

    public interface TelemetryBridgeListener {
        void onTelemetrySnapshot(TelemetrySnapshot snapshot);
        void onConnectionState(String state, String reason);
        void onConnectResult(boolean connected, String deviceName, String errorMessage);
    }

    public static class BlackboxEvent {
        public final String timestamp;
        public final String type;
        public final String message;

        public BlackboxEvent(String timestamp, String type, String message) {
            this.timestamp = timestamp;
            this.type = type;
            this.message = message;
        }
    }

    public static class BlackboxSnapshot {
        public final String deviceModel;
        public final String androidVersion;
        public final double garminRxHz;
        public final double androidInjectHz;
        public final long maxPacketGapMs;
        public final long droppedPackets;
        public final long corruptedPackets;
        public final long ggaPackets;
        public final long rmcPackets;
        public final long filteredSpikes;
        public final long watchdogTimeoutMs;
        public final boolean isBackgroundMode;
        public final List<BlackboxEvent> events;

        public BlackboxSnapshot(
            String deviceModel,
            String androidVersion,
            double garminRxHz,
            double androidInjectHz,
            long maxPacketGapMs,
            long droppedPackets,
            long corruptedPackets,
            long ggaPackets,
            long rmcPackets,
            long filteredSpikes,
            long watchdogTimeoutMs,
            boolean isBackgroundMode,
            List<BlackboxEvent> events
        ) {
            this.deviceModel = deviceModel;
            this.androidVersion = androidVersion;
            this.garminRxHz = garminRxHz;
            this.androidInjectHz = androidInjectHz;
            this.maxPacketGapMs = maxPacketGapMs;
            this.droppedPackets = droppedPackets;
            this.corruptedPackets = corruptedPackets;
            this.ggaPackets = ggaPackets;
            this.rmcPackets = rmcPackets;
            this.filteredSpikes = filteredSpikes;
            this.watchdogTimeoutMs = watchdogTimeoutMs;
            this.isBackgroundMode = isBackgroundMode;
            this.events = events;
        }
    }

    public static class TelemetrySnapshot {
        public final String connectionState;
        public final String deviceName;
        public final double latitude;
        public final double longitude;
        public final String gnssTime;
        public final String injectedTime;
        public final long mockLatencyMs;
        public final boolean hasFix;
        public final int fixQuality;
        public final String fixQualityLabel;
        public final double updateRateHz;
        public final double speedKmh;
        public final double speedMps;
        public final double bearingDeg;
        public final double ellipsoidalAltitudeM;
        public final double orthometricAltitudeM;
        public final double geoidSeparationM;
        public final double hdop;
        public final double accuracyM;
        public final int totalSatsInUse;
        public final int gpsSatsInUse;
        public final int glonassSatsInUse;
        public final long ggaPackets;
        public final long rmcPackets;
        public final long droppedPackets;
        public final long corruptedPackets;

        public TelemetrySnapshot(
            String connectionState,
            String deviceName,
            double latitude,
            double longitude,
            String gnssTime,
            String injectedTime,
            long mockLatencyMs,
            boolean hasFix,
            int fixQuality,
            String fixQualityLabel,
            double updateRateHz,
            double speedKmh,
            double speedMps,
            double bearingDeg,
            double ellipsoidalAltitudeM,
            double orthometricAltitudeM,
            double geoidSeparationM,
            double hdop,
            double accuracyM,
            int totalSatsInUse,
            int gpsSatsInUse,
            int glonassSatsInUse,
            long ggaPackets,
            long rmcPackets,
            long droppedPackets,
            long corruptedPackets
        ) {
            this.connectionState = connectionState;
            this.deviceName = deviceName;
            this.latitude = latitude;
            this.longitude = longitude;
            this.gnssTime = gnssTime;
            this.injectedTime = injectedTime;
            this.mockLatencyMs = mockLatencyMs;
            this.hasFix = hasFix;
            this.fixQuality = fixQuality;
            this.fixQualityLabel = fixQualityLabel;
            this.updateRateHz = updateRateHz;
            this.speedKmh = speedKmh;
            this.speedMps = speedMps;
            this.bearingDeg = bearingDeg;
            this.ellipsoidalAltitudeM = ellipsoidalAltitudeM;
            this.orthometricAltitudeM = orthometricAltitudeM;
            this.geoidSeparationM = geoidSeparationM;
            this.hdop = hdop;
            this.accuracyM = accuracyM;
            this.totalSatsInUse = totalSatsInUse;
            this.gpsSatsInUse = gpsSatsInUse;
            this.glonassSatsInUse = glonassSatsInUse;
            this.ggaPackets = ggaPackets;
            this.rmcPackets = rmcPackets;
            this.droppedPackets = droppedPackets;
            this.corruptedPackets = corruptedPackets;
        }
    }

    private static volatile TelemetryBridgeListener bridgeListener;
    private static volatile GnssForegroundService activeInstance;
    private static volatile boolean appInBackground = false;
    private static volatile String currentConnectionState = "disconnected";
    private static volatile String currentDeviceName = "";

    // Persistent Blackbox & Accumulated GNSS Session State (never cleared by GSV/GSA lines)
    private static final Object TELEMETRY_LOCK = new Object();
    private static final ArrayDeque<BlackboxEvent> blackboxEvents = new ArrayDeque<>();
    private static final ArrayDeque<Long> rxTimestamps = new ArrayDeque<>();
    private static final ArrayDeque<Long> injectTimestamps = new ArrayDeque<>();
    private static volatile long maxPacketGapMs = 0L;
    private static volatile long prevPositionPacketMs = 0L;
    private static final AtomicLong droppedDelayedPackets = new AtomicLong(0L);
    private static final AtomicLong corruptedChecksumPackets = new AtomicLong(0L);
    private static final AtomicLong ggaPacketCount = new AtomicLong(0L);
    private static final AtomicLong rmcPacketCount = new AtomicLong(0L);
    private static final AtomicLong filteredSpikeCount = new AtomicLong(0L);
    private static volatile long lastSpikeLogTimeMs = 0L;
    private static volatile long lastCorruptLogTimeMs = 0L;
    private static volatile long lastBufferDrainLogTimeMs = 0L;

    // Persistent accumulated GGA + RMC state
    private static volatile double lastLat = Double.NaN;
    private static volatile double lastLon = Double.NaN;
    private static volatile double lastAlt = 0.0;
    private static volatile double lastGeoid = 0.0;
    private static volatile double lastEllipsoidalAlt = 0.0;
    private static volatile double lastHdop = 1.0;
    private static volatile double lastVdop = 1.2;
    private static volatile double lastAccuracyM = 0.0;
    private static volatile int lastSats = 0;
    private static volatile int lastGpsSats = 0;
    private static volatile int lastGlonassSats = 0;
    private static volatile int lastFixQuality = 0;
    private static volatile int lastGsaMode = 0;
    private static volatile String lastFixQualityLabel = "SEM FIX";
    private static volatile double lastSpeedMs = 0.0;
    private static volatile double lastBearing = 0.0;
    private static volatile String lastGnssTime = "--:--:--.---";
    private static volatile String lastInjectedTime = "--:--:--.---";
    private static volatile String lastGgaUtc = "";
    private static volatile long lastGnssEpochMs = 0L;
    private static volatile long lastMockLatencyMs = 0L;
    private static volatile boolean hasValidFix = false;

    public static void setBridgeListener(TelemetryBridgeListener listener) {
        bridgeListener = listener;
    }

    public static void setAppInBackground(boolean inBackground) {
        appInBackground = inBackground;
        if (!inBackground) {
            GnssForegroundService svc = activeInstance;
            if (svc != null) {
                svc.lastUiEmitMs = 0L;
            }
        }
    }

    public static void updateLiveOptions(double odometerFactor) {
        GnssForegroundService svc = activeInstance;
        if (svc != null) {
            svc.odometerFactor = Math.max(0.8, Math.min(1.2, odometerFactor));
        }
    }

    public static void resetSessionMetrics() {
        synchronized (TELEMETRY_LOCK) {
            blackboxEvents.clear();
            rxTimestamps.clear();
            injectTimestamps.clear();
            maxPacketGapMs = 0L;
            prevPositionPacketMs = 0L;
            droppedDelayedPackets.set(0L);
            corruptedChecksumPackets.set(0L);
            ggaPacketCount.set(0L);
            rmcPacketCount.set(0L);
            filteredSpikeCount.set(0L);
            lastSpikeLogTimeMs = 0L;
            lastCorruptLogTimeMs = 0L;
            lastBufferDrainLogTimeMs = 0L;
            resetAccumulatedState();
        }
    }

    private static void resetAccumulatedState() {
        lastLat = Double.NaN;
        lastLon = Double.NaN;
        lastAlt = 0.0;
        lastGeoid = 0.0;
        lastEllipsoidalAlt = 0.0;
        lastHdop = 1.0;
        lastVdop = 1.2;
        lastAccuracyM = 0.0;
        lastSats = 0;
        lastGpsSats = 0;
        lastGlonassSats = 0;
        lastFixQuality = 0;
        lastGsaMode = 0;
        lastFixQualityLabel = "SEM FIX";
        lastSpeedMs = 0.0;
        lastBearing = 0.0;
        lastGnssTime = "--:--:--.---";
        lastInjectedTime = "--:--:--.---";
        lastGgaUtc = "";
        lastGnssEpochMs = 0L;
        lastMockLatencyMs = 0L;
        hasValidFix = false;
    }

    private static void logBlackboxEvent(String type, String message) {
        String ts = new SimpleDateFormat("HH:mm:ss.SSS", Locale.US).format(new Date());
        synchronized (TELEMETRY_LOCK) {
            if (blackboxEvents.size() >= MAX_BLACKBOX_EVENTS) {
                blackboxEvents.removeLast();
            }
            blackboxEvents.addFirst(new BlackboxEvent(ts, type, message));
        }
    }

    public static BlackboxSnapshot getBlackboxSnapshot() {
        long now = System.currentTimeMillis();
        long cutoff = now - 1000L;
        double rxHz;
        double injectHz;
        long maxGap;
        List<BlackboxEvent> eventsCopy;

        synchronized (TELEMETRY_LOCK) {
            while (!rxTimestamps.isEmpty() && rxTimestamps.peekFirst() <= cutoff) {
                rxTimestamps.removeFirst();
            }
            while (!injectTimestamps.isEmpty() && injectTimestamps.peekFirst() <= cutoff) {
                injectTimestamps.removeFirst();
            }
            rxHz = (double) rxTimestamps.size();
            injectHz = (double) injectTimestamps.size();
            maxGap = maxPacketGapMs;
            eventsCopy = new ArrayList<>(blackboxEvents);
        }

        String model = (Build.MANUFACTURER + " " + Build.MODEL).trim();
        String androidVer = "Android " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")";

        return new BlackboxSnapshot(
            model,
            androidVer,
            rxHz,
            injectHz,
            maxGap,
            droppedDelayedPackets.get(),
            corruptedChecksumPackets.get(),
            ggaPacketCount.get(),
            rmcPacketCount.get(),
            filteredSpikeCount.get(),
            WATCHDOG_TIMEOUT_MS,
            appInBackground,
            eventsCopy
        );
    }

    public static TelemetrySnapshot getTelemetrySnapshot() {
        long now = System.currentTimeMillis();
        long cutoff = now - 1000L;
        double injectHz;
        double rxHz;

        synchronized (TELEMETRY_LOCK) {
            while (!rxTimestamps.isEmpty() && rxTimestamps.peekFirst() <= cutoff) {
                rxTimestamps.removeFirst();
            }
            while (!injectTimestamps.isEmpty() && injectTimestamps.peekFirst() <= cutoff) {
                injectTimestamps.removeFirst();
            }
            rxHz = (double) rxTimestamps.size();
            injectHz = (double) injectTimestamps.size();
        }

        double effectiveHz = injectHz > 0.0 ? injectHz : rxHz;
        boolean fixActive = lastFixQuality > 0 && !Double.isNaN(lastLat) && lastLat != 0.0;

        return new TelemetrySnapshot(
            currentConnectionState,
            currentDeviceName,
            lastLat,
            lastLon,
            lastGnssTime,
            lastInjectedTime,
            lastMockLatencyMs,
            fixActive,
            lastFixQuality,
            lastFixQualityLabel,
            effectiveHz,
            lastSpeedMs * 3.6,
            lastSpeedMs,
            lastBearing,
            lastEllipsoidalAlt,
            lastAlt,
            lastGeoid,
            lastHdop,
            lastAccuracyM,
            lastSats,
            lastGpsSats,
            lastGlonassSats,
            ggaPacketCount.get(),
            rmcPacketCount.get(),
            droppedDelayedPackets.get(),
            corruptedChecksumPackets.get()
        );
    }

    private static void recordRxPacket(long nowMs) {
        long cutoff = nowMs - 1000L;
        synchronized (TELEMETRY_LOCK) {
            if (prevPositionPacketMs > 0L) {
                long gap = nowMs - prevPositionPacketMs;
                if (gap > maxPacketGapMs) {
                    maxPacketGapMs = gap;
                }
            }
            prevPositionPacketMs = nowMs;
            rxTimestamps.addLast(nowMs);
            while (!rxTimestamps.isEmpty() && rxTimestamps.peekFirst() <= cutoff) {
                rxTimestamps.removeFirst();
            }
        }
    }

    private static void recordInjectPacket(long nowMs) {
        long cutoff = nowMs - 1000L;
        synchronized (TELEMETRY_LOCK) {
            injectTimestamps.addLast(nowMs);
            while (!injectTimestamps.isEmpty() && injectTimestamps.peekFirst() <= cutoff) {
                injectTimestamps.removeFirst();
            }
        }
    }

    private final AtomicBoolean isRunning = new AtomicBoolean(false);
    private final AtomicBoolean shouldMaintainConnection = new AtomicBoolean(false);
    private final AtomicBoolean isReconnecting = new AtomicBoolean(false);

    private volatile String activeDeviceAddress = null;
    private volatile String activeDeviceName = "Receptor GNSS";
    private volatile long lastPacketTimeMs = 0L;
    private volatile long lastKeepAliveMs = 0L;
    private volatile long lastGsvElapsedMs = 0L;
    private volatile long lastAlarmTimeMs = 0L;
    private volatile long lastUiEmitMs = 0L;

    private BluetoothSocket btSocket;
    private volatile OutputStream btOutputStream;
    private Thread readerThread;
    private ScheduledExecutorService watchdogExecutor;
    private PowerManager.WakeLock wakeLock;
    private WifiManager.WifiLock wifiLock;
    private ToneGenerator toneGenerator;

    // GNSS UTC date tracking
    private volatile int gnssYear = -1;
    private volatile int gnssMonth = -1;
    private volatile int gnssDay = -1;

    // Kinematic sanity filter anchor
    private volatile double lastInjectedLat = Double.NaN;
    private volatile double lastInjectedLon = Double.NaN;
    private volatile long lastInjectedAtMs = 0L;

    private volatile double odometerFactor = 1.0;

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
            currentConnectionState = "disconnected";
            currentDeviceName = "";
            synchronized (TELEMETRY_LOCK) {
                resetAccumulatedState();
            }
            logBlackboxEvent("DISCONNECT", "Desconexão solicitada pelo usuário. GPS interno restaurado.");
            emitState("disconnected", "user_requested");
            stopForegroundCompat();
            stopSelf();
            return START_NOT_STICKY;
        }

        if (ACTION_START.equals(action)) {
            String address = intent.getStringExtra(EXTRA_ADDRESS);
            odometerFactor = Math.max(0.8, Math.min(1.2, intent.getDoubleExtra(EXTRA_ODOMETER_FACTOR, 1.0)));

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
            try {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
            } catch (SecurityException se) {
                startForeground(NOTIFICATION_ID, notification);
            }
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
        resetSessionMetrics();
        logBlackboxEvent("CONNECT", "PitStop GNSS Pro " + APP_VERSION + ": iniciando conexão SPP Zero-Delay com " + address + " (Watchdog 5000ms · Keep-Alive 2000ms).");

        BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
        if (adapter == null) {
            currentConnectionState = "disconnected";
            logBlackboxEvent("ERROR", "Adaptador Bluetooth indisponível.");
            emitConnectResult(false, "", "Bluetooth indisponível neste dispositivo.");
            stopForegroundCompat();
            stopSelf();
            return;
        }

        activeDeviceAddress = address;
        shouldMaintainConnection.set(true);
        resetKinematicAnchor();

        new Thread(() -> {
            try {
                acquireRallyWakeLock();
                BluetoothDevice device = adapter.getRemoteDevice(address);
                activeDeviceName = device.getName() != null ? device.getName() : address;
                currentDeviceName = activeDeviceName;

                openSppSocketAndStartLoop(adapter, address);
                currentConnectionState = "connected";

                updateNotificationText(
                    "PitStop GNSS Pro · " + activeDeviceName,
                    "Provedor 10 Hz ativo"
                );
                startWatchdog();
                emitState("connected", "spp_ready");
                emitConnectResult(true, activeDeviceName, null);
            } catch (Exception e) {
                shouldMaintainConnection.set(false);
                currentConnectionState = "disconnected";
                currentDeviceName = "";
                disconnectInternal(true);
                logBlackboxEvent("ERROR", "Falha ao conectar SPP: " + e.getMessage());
                emitConnectResult(false, "", "Falha ao conectar Bluetooth SPP: " + e.getMessage());
                stopForegroundCompat();
                stopSelf();
            }
        }, "PitStop-FGS-Connect").start();
    }

    @SuppressLint("MissingPermission")
    private BluetoothSocket connectWithFallbacks(BluetoothDevice device) throws Exception {
        // 1. Standard secure RFCOMM SPP
        try {
            BluetoothSocket sock = device.createRfcommSocketToServiceRecord(SPP_UUID);
            sock.connect();
            logBlackboxEvent("CONNECT", "Socket SPP padrão conectado com sucesso.");
            return sock;
        } catch (Exception primaryErr) {
            logBlackboxEvent("FALLBACK", "SPP padrão falhou (" + primaryErr.getMessage() + "), tentando Insecure SPP...");
        }

        // 2. Fallback: Insecure RFCOMM SPP (Android 15/16 One UI & Garmin GLO 2)
        try {
            BluetoothSocket insecureSock = device.createInsecureRfcommSocketToServiceRecord(SPP_UUID);
            insecureSock.connect();
            logBlackboxEvent("FALLBACK", "Socket Insecure SPP conectado com sucesso.");
            return insecureSock;
        } catch (Exception insecureErr) {
            logBlackboxEvent("FALLBACK", "Insecure SPP falhou (" + insecureErr.getMessage() + "), tentando canal RFCOMM 1...");
        }

        // 3. Fallback: Direct RFCOMM Channel 1 reflection
        try {
            Method createMethod = device.getClass().getMethod("createRfcommSocket", int.class);
            BluetoothSocket ch1Sock = (BluetoothSocket) createMethod.invoke(device, 1);
            if (ch1Sock != null) {
                ch1Sock.connect();
                logBlackboxEvent("FALLBACK", "Canal RFCOMM 1 conectado com sucesso.");
                return ch1Sock;
            }
            throw new IllegalStateException("createRfcommSocket(1) retornou null");
        } catch (Exception ch1Err) {
            logBlackboxEvent("ERROR", "Todos os métodos de socket RFCOMM falharam: " + ch1Err.getMessage());
            throw ch1Err;
        }
    }

    @SuppressLint("MissingPermission")
    private void openSppSocketAndStartLoop(BluetoothAdapter adapter, String address) throws Exception {
        adapter.cancelDiscovery();
        BluetoothDevice device = adapter.getRemoteDevice(address);
        String devName = device.getName() != null ? device.getName() : "";
        String lowerName = devName.toLowerCase(Locale.US);

        btSocket = connectWithFallbacks(device);
        btOutputStream = btSocket.getOutputStream();

        // Skip $PMTK220,100*2F on Garmin / GLO devices to prevent initial buffer stalls
        if (lowerName.contains("garmin") || lowerName.contains("glo")) {
            logBlackboxEvent("CONNECT", "Receptor Garmin/GLO detectado: comando $PMTK220 omitido.");
        } else {
            try {
                btOutputStream.write("$PMTK220,100*2F\r\n".getBytes(StandardCharsets.US_ASCII));
                btOutputStream.flush();
                logBlackboxEvent("CONNECT", "Comando 10 Hz ($PMTK220,100*2F) enviado via Bluetooth SPP.");
            } catch (Exception cmdErr) {
                logBlackboxEvent("FALLBACK", "Aviso ao enviar comando 10 Hz: " + cmdErr.getMessage());
            }
        }

        enableMockProviders();
        synchronized (TELEMETRY_LOCK) {
            prevPositionPacketMs = 0L;
        }
        long now = System.currentTimeMillis();
        lastPacketTimeMs = now;
        lastKeepAliveMs = now;
        lastGsvElapsedMs = 0L;
        isRunning.set(true);
        startNmeaReaderLoop();
    }

    private void resetKinematicAnchor() {
        lastInjectedLat = Double.NaN;
        lastInjectedLon = Double.NaN;
        lastInjectedAtMs = 0L;
    }

    /**
     * Zero-Delay Full-Queue Drain Loop:
     * 1) Blocks on reader.readLine() until at least one complete line arrives.
     * 2) While reader.ready() is true, drains ALL queued lines until the buffer is 100% empty.
     * 3) Validates XOR checksum on every complete line, keeps ONLY the newest GGA, newest RMC, and latest GSA.
     * 4) Updates position/altitude/HDOP on GGA (no injection), and injects ONCE per cycle on RMC.
     */
    private void startNmeaReaderLoop() {
        readerThread = new Thread(() -> {
            Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO);
            try {
                BufferedReader reader = new BufferedReader(
                    new InputStreamReader(btSocket.getInputStream(), StandardCharsets.US_ASCII)
                );

                while (isRunning.get()) {
                    String firstLine = reader.readLine();
                    if (firstLine == null) {
                        if (shouldMaintainConnection.get()) {
                            long nowEof = System.currentTimeMillis();
                            logBlackboxEvent("ERROR", "Stream Bluetooth SPP encerrado (EOF).");
                            playNativeAlertBeep(nowEof);
                        }
                        break;
                    }

                    List<String> pendingLines = new ArrayList<>();
                    pendingLines.add(firstLine);
                    while (isRunning.get() && pendingLines.size() < MAX_DRAIN_READ_LINES && reader.ready()) {
                        String nextLine = reader.readLine();
                        if (nextLine == null) {
                            break;
                        }
                        pendingLines.add(nextLine);
                    }

                    long nowMs = System.currentTimeMillis();
                    lastPacketTimeMs = nowMs;

                    String latestGga = null;
                    String latestRmc = null;
                    String latestGpGsa = null;
                    String latestGlGsa = null;
                    String latestGnGsa = null;
                    int ggaInBurst = 0;
                    int rmcInBurst = 0;

                    for (int i = 0; i < pendingLines.size(); i++) {
                        String trimmed = pendingLines.get(i).trim();
                        if (trimmed.isEmpty()) {
                            continue;
                        }

                        // Strict NMEA Checksum (XOR) validation before parsing
                        if (!isValidNmeaChecksum(trimmed)) {
                            long totalCorrupt = corruptedChecksumPackets.incrementAndGet();
                            if (nowMs - lastCorruptLogTimeMs > 2000L) {
                                lastCorruptLogTimeMs = nowMs;
                                logBlackboxEvent(
                                    "DROP",
                                    "Pacote NMEA corrompido rejeitado (Checksum XOR inválido). Total: " + totalCorrupt
                                );
                            }
                            continue;
                        }

                        int star = trimmed.indexOf('*');
                        String body = trimmed.substring(1, star);
                        int comma = body.indexOf(',');
                        String header = (comma > 0 ? body.substring(0, comma) : body).toUpperCase(Locale.US);
                        String type = header.length() >= 5 ? header.substring(2) : "";

                        if ("GGA".equals(type)) {
                            ggaInBurst++;
                            latestGga = trimmed;
                        } else if ("RMC".equals(type)) {
                            rmcInBurst++;
                            latestRmc = trimmed;
                        } else if ("GSA".equals(type)) {
                            String talker = header.substring(0, 2);
                            if ("GP".equals(talker)) latestGpGsa = trimmed;
                            else if ("GL".equals(talker)) latestGlGsa = trimmed;
                            else if ("GN".equals(talker)) latestGnGsa = trimmed;
                        } else if ("GSV".equals(type)) {
                            // Throttle satellite constellation sentences ($GPGSV/$GLGSV/$GAGSV/$GBGSV) to max 1 Hz
                            long elapsedNow = SystemClock.elapsedRealtime();
                            if (elapsedNow - lastGsvElapsedMs >= GSV_THROTTLE_MS) {
                                lastGsvElapsedMs = elapsedNow;
                            }
                            continue;
                        }
                    }

                    int discardedIntermediate = Math.max(0, ggaInBurst - 1) + Math.max(0, rmcInBurst - 1);
                    if (discardedIntermediate > 0) {
                        long totalDropped = droppedDelayedPackets.addAndGet(discardedIntermediate);
                        if (nowMs - lastBufferDrainLogTimeMs > 2000L) {
                            lastBufferDrainLogTimeMs = nowMs;
                            logBlackboxEvent(
                                "DROP",
                                "Drenagem Zero-Delay descartou " + discardedIntermediate + " pacotes intermediários atrasados da fila (total: " + totalDropped + ")."
                            );
                        }
                    }

                    // Process latest GSA -> latest GGA (updates coords/alt/HDOP only) -> latest RMC (10 Hz direct speed & single injection)
                    if (latestGpGsa != null) processNmeaLine(latestGpGsa, nowMs);
                    if (latestGlGsa != null) processNmeaLine(latestGlGsa, nowMs);
                    if (latestGnGsa != null) processNmeaLine(latestGnGsa, nowMs);
                    if (latestGga != null) processNmeaLine(latestGga, nowMs);
                    if (latestRmc != null) processNmeaLine(latestRmc, nowMs);

                    // Send accumulated telemetry snapshot every 250ms when app is visible; 0 IPC when minimized
                    if (!appInBackground && (nowMs - lastUiEmitMs >= UI_EMIT_INTERVAL_MS)) {
                        lastUiEmitMs = nowMs;
                        emitTelemetrySnapshot();
                    }
                }
            } catch (Exception e) {
                if (shouldMaintainConnection.get()) {
                    long nowErr = System.currentTimeMillis();
                    logBlackboxEvent("ERROR", "Conexão Bluetooth SPP interrompida: " + e.getMessage());
                    playNativeAlertBeep(nowErr);
                }
            } finally {
                isRunning.set(false);
            }
        }, "PitStop-FGS-NMEA-10Hz");
        readerThread.setPriority(Thread.MAX_PRIORITY);
        readerThread.start();
    }

    private static boolean isValidNmeaChecksum(String sentence) {
        if (sentence == null) return false;
        int len = sentence.length();
        if (len < 6 || sentence.charAt(0) != '$') return false;
        // Reject merged/concatenated sentences on the same line
        if (sentence.indexOf('$', 1) != -1) return false;

        int starIdx = sentence.indexOf('*');
        if (starIdx <= 1 || starIdx + 3 != len) return false;

        int hi = Character.digit(sentence.charAt(starIdx + 1), 16);
        int lo = Character.digit(sentence.charAt(starIdx + 2), 16);
        if (hi < 0 || lo < 0) return false;
        int expected = (hi << 4) | lo;

        int xor = 0;
        for (int i = 1; i < starIdx; i++) {
            xor ^= (sentence.charAt(i) & 0xFF);
        }
        return xor == expected;
    }

    private void processNmeaLine(String sentence, long nowMs) {
        int star = sentence.indexOf('*');
        String body = star > 0 ? sentence.substring(1, star) : sentence.substring(1);
        String[] parts = body.split(",", -1);
        if (parts.length < 2) return;

        String header = parts[0].toUpperCase(Locale.US);
        String type = header.length() >= 5 ? header.substring(2) : "";

        if ("GGA".equals(type) && parts.length >= 10) {
            ggaPacketCount.incrementAndGet();
            handleGgaSentence(parts, nowMs);
        } else if ("RMC".equals(type) && parts.length >= 10) {
            rmcPacketCount.incrementAndGet();
            handleRmcSentence(parts, nowMs);
        } else if ("GSA".equals(type) && parts.length >= 18) {
            handleGsaSentence(header, parts);
        }
        // $GPGSV / $GLGSV / $GNVTG / etc. never overwrite lastLat / lastLon / lastAlt / lastFixQuality
    }

    private void handleGgaSentence(String[] parts, long nowMs) {
        if (!parts[1].isEmpty()) {
            lastGgaUtc = parts[1];
            long epoch = parseGnssUtcEpochMs(parts[1], nowMs);
            if (epoch > 0L) {
                lastGnssEpochMs = epoch;
                lastGnssTime = formatLocalTimeMs(epoch);
            }
        }

        int qual = lastFixQuality;
        if (!parts[6].isEmpty()) {
            try {
                qual = Integer.parseInt(parts[6]);
            } catch (NumberFormatException ignored) {}
        }

        if (qual > 0) {
            hasValidFix = true;
            lastFixQuality = qual;
            updateFixQualityLabel();

            double lat = parseCoord(parts[2], parts[3]);
            double lon = parseCoord(parts[4], parts[5]);
            if (!Double.isNaN(lat) && !Double.isNaN(lon)) {
                lastLat = lat;
                lastLon = lon;
            }
            if (!parts[7].isEmpty()) {
                try {
                    lastSats = Integer.parseInt(parts[7]);
                } catch (NumberFormatException ignored) {}
            }
            if (!parts[8].isEmpty()) {
                try {
                    lastHdop = Double.parseDouble(parts[8]);
                    double accFactor = (lastFixQuality == 2) ? 1.8 : 2.5;
                    lastAccuracyM = Math.max(0.5, lastHdop * accFactor);
                } catch (NumberFormatException ignored) {}
            }
            if (!parts[9].isEmpty()) {
                try {
                    lastAlt = Double.parseDouble(parts[9]);
                } catch (NumberFormatException ignored) {}
            }
            if (parts.length > 11 && !parts[11].isEmpty()) {
                try {
                    lastGeoid = Double.parseDouble(parts[11]);
                } catch (NumberFormatException ignored) {}
            }
            lastEllipsoidalAlt = lastAlt + lastGeoid;
        } else {
            if (hasValidFix || lastFixQuality > 0) {
                hasValidFix = false;
                resetKinematicAnchor();
                logBlackboxEvent("FIX_LOST", "GGA reportou qualidade 0 (Sem Fix).");
                playNativeAlertBeep(nowMs);
            }
            lastFixQuality = 0;
            updateFixQualityLabel();
        }
    }

    private void handleRmcSentence(String[] parts, long nowMs) {
        if (!parts[9].isEmpty() && parts[9].length() >= 6) {
            parseNmeaDate(parts[9]);
        }
        if (!parts[1].isEmpty()) {
            long epoch = parseGnssUtcEpochMs(parts[1], nowMs);
            if (epoch > 0L) {
                lastGnssEpochMs = epoch;
                lastGnssTime = formatLocalTimeMs(epoch);
            }
        }

        if ("A".equals(parts[2])) {
            hasValidFix = true;
            if (lastFixQuality == 0) {
                lastFixQuality = 1;
                updateFixQualityLabel();
            }

            // Update coordinates from RMC if GGA hasn't updated this UTC epoch yet
            if (Double.isNaN(lastLat) || Double.isNaN(lastLon) || lastLat == 0.0 || !parts[1].equals(lastGgaUtc)) {
                double lat = parseCoord(parts[3], parts[4]);
                double lon = parseCoord(parts[5], parts[6]);
                if (!Double.isNaN(lat) && !Double.isNaN(lon)) {
                    lastLat = lat;
                    lastLon = lon;
                }
            }

            if (!parts[7].isEmpty()) {
                try {
                    float knots = Float.parseFloat(parts[7]);
                    double mps = Math.max(0.0, (knots * KNOTS_TO_MPS) * odometerFactor);
                    if (mps <= MAX_VALID_SPEED_MPS) {
                        lastSpeedMs = mps;
                    } else {
                        filteredSpikeCount.incrementAndGet();
                        logSpikeFiltered(
                            "Filtro anti-picos rejeitou velocidade > 260 km/h ("
                                + String.format(Locale.US, "%.1f", mps * 3.6) + " km/h).",
                            nowMs
                        );
                        return;
                    }
                } catch (NumberFormatException ignored) {}
            }

            if (!parts[8].isEmpty()) {
                try {
                    double b = Double.parseDouble(parts[8]) % 360.0;
                    if (b < 0.0) b += 360.0;
                    lastBearing = b;
                } catch (NumberFormatException ignored) {}
            }

            // Single synchronized LocationManager injection per 100ms cycle (on RMC with updated speed & bearing)
            if (!Double.isNaN(lastLat) && !Double.isNaN(lastLon)) {
                recordRxPacket(nowMs);
                injectMockLocation(nowMs);
            }
        } else if ("V".equals(parts[2])) {
            if (hasValidFix) {
                hasValidFix = false;
                lastFixQuality = 0;
                updateFixQualityLabel();
                resetKinematicAnchor();
                logBlackboxEvent("FIX_LOST", "RMC reportou status V (Fix GPS perdido).");
                playNativeAlertBeep(nowMs);
            }
        }
    }

    private void handleGsaSentence(String header, String[] parts) {
        String talker = header.length() >= 2 ? header.substring(0, 2) : "GP";

        if (!parts[2].isEmpty()) {
            try {
                lastGsaMode = Integer.parseInt(parts[2]);
                updateFixQualityLabel();
            } catch (NumberFormatException ignored) {}
        }

        int gpsCount = 0;
        int glonassCount = 0;
        int sysId = -1;
        if (parts.length >= 19 && !parts[18].isEmpty()) {
            try {
                sysId = Integer.parseInt(parts[18].trim());
            } catch (NumberFormatException ignored) {}
        }

        for (int i = 3; i <= 14; i++) {
            if (parts[i].isEmpty()) continue;
            try {
                int prn = Integer.parseInt(parts[i].trim());
                if (prn <= 0) continue;
                if ("GL".equals(talker) || sysId == 2 || (prn >= 65 && prn <= 96)) {
                    glonassCount++;
                } else if ("GP".equals(talker) || sysId == 1 || (prn >= 1 && prn <= 32)) {
                    gpsCount++;
                }
            } catch (NumberFormatException ignored) {}
        }

        if ("GP".equals(talker) || sysId == 1) {
            lastGpsSats = gpsCount;
        } else if ("GL".equals(talker) || sysId == 2) {
            lastGlonassSats = glonassCount;
        } else if ("GN".equals(talker)) {
            if (gpsCount > 0) lastGpsSats = gpsCount;
            if (glonassCount > 0) lastGlonassSats = glonassCount;
        }

        if (!parts[16].isEmpty()) {
            try {
                lastHdop = Double.parseDouble(parts[16]);
                double accFactor = (lastFixQuality == 2) ? 1.8 : 2.5;
                lastAccuracyM = Math.max(0.5, lastHdop * accFactor);
            } catch (NumberFormatException ignored) {}
        }
        if (!parts[17].isEmpty()) {
            try {
                lastVdop = Double.parseDouble(parts[17]);
            } catch (NumberFormatException ignored) {}
        }
    }

    private void updateFixQualityLabel() {
        if (lastFixQuality <= 0) {
            lastFixQualityLabel = "SEM FIX";
        } else if (lastFixQuality == 2) {
            lastFixQualityLabel = "DGPS / SBAS";
        } else if (lastFixQuality == 4 || lastFixQuality == 5) {
            lastFixQualityLabel = "RTK";
        } else if (lastGsaMode == 2) {
            lastFixQualityLabel = "NORMAL 2D";
        } else {
            lastFixQualityLabel = "NORMAL 3D";
        }
    }

    private void parseNmeaDate(String ddmmyy) {
        if (ddmmyy.length() < 6) return;
        try {
            int dd = Integer.parseInt(ddmmyy.substring(0, 2));
            int mm = Integer.parseInt(ddmmyy.substring(2, 4));
            int yy = Integer.parseInt(ddmmyy.substring(4, 6));
            if (dd >= 1 && dd <= 31 && mm >= 1 && mm <= 12) {
                gnssDay = dd;
                gnssMonth = mm;
                gnssYear = 2000 + yy;
            }
        } catch (NumberFormatException ignored) {}
    }

    private long parseGnssUtcEpochMs(String rawUtc, long nowMs) {
        if (rawUtc == null || rawUtc.length() < 6) return -1L;
        try {
            int hh = Integer.parseInt(rawUtc.substring(0, 2));
            int mm = Integer.parseInt(rawUtc.substring(2, 4));
            int ss = Integer.parseInt(rawUtc.substring(4, 6));
            int ms = 0;
            int dotIdx = rawUtc.indexOf('.');
            if (dotIdx >= 0 && dotIdx + 1 < rawUtc.length()) {
                String frac = rawUtc.substring(dotIdx + 1);
                while (frac.length() < 3) frac = frac + "0";
                if (frac.length() > 3) frac = frac.substring(0, 3);
                ms = Integer.parseInt(frac);
            }

            Calendar cal = Calendar.getInstance(TimeZone.getTimeZone("UTC"));
            if (gnssYear > 0 && gnssMonth > 0 && gnssDay > 0) {
                cal.set(Calendar.YEAR, gnssYear);
                cal.set(Calendar.MONTH, gnssMonth - 1);
                cal.set(Calendar.DAY_OF_MONTH, gnssDay);
            } else {
                cal.setTimeInMillis(nowMs);
            }
            cal.set(Calendar.HOUR_OF_DAY, hh);
            cal.set(Calendar.MINUTE, mm);
            cal.set(Calendar.SECOND, ss);
            cal.set(Calendar.MILLISECOND, ms);

            long epoch = cal.getTimeInMillis();
            if (gnssYear <= 0) {
                if (epoch - nowMs > 43200000L) epoch -= 86400000L;
                else if (nowMs - epoch > 43200000L) epoch += 86400000L;
            }
            return epoch;
        } catch (Exception ignored) {
            return -1L;
        }
    }

    private static String formatLocalTimeMs(long epochMs) {
        return new SimpleDateFormat("HH:mm:ss.SSS", Locale.getDefault()).format(new Date(epochMs));
    }

    private void logSpikeFiltered(String msg, long nowMs) {
        if (nowMs - lastSpikeLogTimeMs > 2000L) {
            lastSpikeLogTimeMs = nowMs;
            logBlackboxEvent("DROP", msg);
        }
    }

    private void injectMockLocation(long nowMs) {
        if (Double.isNaN(lastLat) || Double.isNaN(lastLon) || lastLat == 0.0) return;

        // Kinematic Sanity Filter #1: reject impossible speeds (> 260 km/h)
        if ((lastSpeedMs * 3.6) > MAX_VALID_SPEED_KMH) {
            filteredSpikeCount.incrementAndGet();
            logSpikeFiltered(
                "Filtro anti-picos rejeitou velocidade > 260 km/h ("
                    + String.format(Locale.US, "%.1f", lastSpeedMs * 3.6) + " km/h).",
                nowMs
            );
            return;
        }

        // Kinematic Sanity Filter #2: reject impossible instantaneous position jumps
        if (lastInjectedAtMs > 0L && !Double.isNaN(lastInjectedLat) && !Double.isNaN(lastInjectedLon)) {
            double dtSec = Math.max(0.05, (nowMs - lastInjectedAtMs) / 1000.0);
            if (dtSec <= 1.5) {
                float[] distRes = new float[1];
                Location.distanceBetween(lastInjectedLat, lastInjectedLon, lastLat, lastLon, distRes);
                double jumpMeters = distRes[0];
                double maxAllowedMeters = Math.max(45.0, 90.0 * dtSec);
                if (jumpMeters > maxAllowedMeters) {
                    filteredSpikeCount.incrementAndGet();
                    logSpikeFiltered(
                        String.format(
                            Locale.US,
                            "Filtro anti-picos descartou salto impossível (%.1fm em %.0fms).",
                            jumpMeters,
                            dtSec * 1000.0
                        ),
                        nowMs
                    );
                    return;
                }
            }
        }

        LocationManager lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) return;

        double ellipsoidalAlt = lastAlt + lastGeoid;
        lastEllipsoidalAlt = ellipsoidalAlt;
        double accFactor = (lastFixQuality == 2) ? 1.8 : 2.5;
        float horizontalAccuracy = (float) Math.max(0.5, lastHdop * accFactor);
        lastAccuracyM = horizontalAccuracy;
        double effectiveVdop = (lastVdop > 0.0) ? lastVdop : lastHdop;
        float verticalAccuracy = (float) Math.max(0.5, effectiveVdop * 2.5);

        long injectNowMs = System.currentTimeMillis();
        long elapsedNanos = SystemClock.elapsedRealtimeNanos();
        boolean injectedAny = false;

        for (String provider : getTargetProviders(lm)) {
            try {
                Location loc = new Location(provider);
                loc.setLatitude(lastLat);
                loc.setLongitude(lastLon);
                loc.setAltitude(ellipsoidalAlt);
                loc.setSpeed((float) lastSpeedMs);
                loc.setBearing((float) lastBearing);
                loc.setAccuracy(horizontalAccuracy);
                loc.setTime(injectNowMs);
                loc.setElapsedRealtimeNanos(elapsedNanos);

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    loc.setBearingAccuracyDegrees(1.5f);
                    loc.setVerticalAccuracyMeters(verticalAccuracy);
                    loc.setSpeedAccuracyMetersPerSecond(0.15f);
                }

                lm.setTestProviderLocation(provider, loc);
                injectedAny = true;
            } catch (Exception ignored) {}
        }

        if (injectedAny) {
            recordInjectPacket(injectNowMs);
            lastInjectedLat = lastLat;
            lastInjectedLon = lastLon;
            lastInjectedAtMs = injectNowMs;
            lastInjectedTime = formatLocalTimeMs(injectNowMs);
            lastMockLatencyMs = Math.max(0L, injectNowMs - nowMs);
        }
    }

    /**
     * 5000ms Passive Watchdog + 2000ms Anti-Sniff Bluetooth Keep-Alive:
     * Sends a lightweight \r\n every 2000ms so Android's Bluetooth controller does not enter Sniff Mode,
     * and only triggers reconnect after 5000ms of true radio silence.
     */
    private void startWatchdog() {
        stopWatchdog();
        lastKeepAliveMs = System.currentTimeMillis();
        watchdogExecutor = Executors.newSingleThreadScheduledExecutor();
        watchdogExecutor.scheduleWithFixedDelay(() -> {
            if (!shouldMaintainConnection.get() || activeDeviceAddress == null) return;
            if (isReconnecting.get()) return;

            long now = System.currentTimeMillis();

            // Anti-Sniff keep-alive every 2000 ms
            if (isRunning.get() && btOutputStream != null && (now - lastKeepAliveMs) >= BT_KEEPALIVE_INTERVAL_MS) {
                lastKeepAliveMs = now;
                try {
                    btOutputStream.write(KEEPALIVE_BYTES);
                    btOutputStream.flush();
                } catch (Exception ignored) {}
            }

            long elapsed = now - lastPacketTimeMs;
            if (!isRunning.get() || (lastPacketTimeMs > 0 && elapsed > WATCHDOG_TIMEOUT_MS)) {
                playNativeAlertBeep(now);
                triggerAutoReconnect(elapsed);
            }
        }, 1000, 1000, TimeUnit.MILLISECONDS);
    }

    private void stopWatchdog() {
        if (watchdogExecutor != null) {
            watchdogExecutor.shutdownNow();
            watchdogExecutor = null;
        }
    }

    private void playNativeAlertBeep(long nowMs) {
        if (nowMs - lastAlarmTimeMs < ALARM_COOLDOWN_MS) return;
        lastAlarmTimeMs = nowMs;
        if (toneGenerator != null) {
            try {
                toneGenerator.startTone(ToneGenerator.TONE_PROP_BEEP2, 240);
            } catch (Exception ignored) {}
        }
    }

    @SuppressLint("MissingPermission")
    private void triggerAutoReconnect(long gapMs) {
        if (!isReconnecting.compareAndSet(false, true)) return;

        new Thread(() -> {
            try {
                currentConnectionState = "reconnecting";
                logBlackboxEvent(
                    "WATCHDOG",
                    "Watchdog 5000ms acionado (silêncio de " + gapMs + " ms). Reconectando..."
                );
                emitState("reconnecting", "watchdog_5000ms");
                closeSocketOnly();

                BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
                if (adapter != null && shouldMaintainConnection.get() && activeDeviceAddress != null) {
                    openSppSocketAndStartLoop(adapter, activeDeviceAddress);
                    currentConnectionState = "connected";
                    logBlackboxEvent("CONNECT", "Conexão SPP recuperada pelo Watchdog.");
                    emitState("connected", "watchdog_recovered");
                }
            } catch (Exception e) {
                logBlackboxEvent("ERROR", "Falha na reconexão Watchdog: " + e.getMessage());
            } finally {
                isReconnecting.set(false);
            }
        }, "PitStop-FGS-Reconnect").start();
    }

    private void emitTelemetrySnapshot() {
        TelemetryBridgeListener listener = bridgeListener;
        if (listener != null && !appInBackground) {
            listener.onTelemetrySnapshot(getTelemetrySnapshot());
        }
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

        try {
            WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wm != null) {
                int lockMode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                    ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                    : WifiManager.WIFI_MODE_FULL_HIGH_PERF;
                wifiLock = wm.createWifiLock(lockMode, "PitStopGNSS:RallyWifiLock");
                wifiLock.setReferenceCounted(false);
                wifiLock.acquire();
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
        if (wifiLock != null) {
            try {
                if (wifiLock.isHeld()) {
                    wifiLock.release();
                }
            } catch (Exception ignored) {}
            wifiLock = null;
        }
    }

    private void closeSocketOnly() {
        isRunning.set(false);
        if (btOutputStream != null) {
            try {
                btOutputStream.close();
            } catch (Exception ignored) {}
            btOutputStream = null;
        }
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
        currentConnectionState = "disconnected";
        currentDeviceName = "";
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
