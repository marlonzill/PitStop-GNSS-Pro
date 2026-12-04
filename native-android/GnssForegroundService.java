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
    private static final UUID SPP_UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");
    private static final double KNOTS_TO_MPS = 0.514444444;

    // Kinematic sanity filter constants (anti-spike protection)
    private static final double MAX_VALID_SPEED_KMH = 260.0;
    private static final double MAX_VALID_SPEED_MPS = MAX_VALID_SPEED_KMH / 3.6;

    // Watchdog & UI throttle intervals
    private static final long WATCHDOG_TIMEOUT_MS = 3000L;
    private static final long ALARM_COOLDOWN_MS = 2500L;
    private static final long UI_EMIT_INTERVAL_MS = 500L;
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

        public TelemetrySnapshot(
            String connectionState,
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
            long droppedPackets
        ) {
            this.connectionState = connectionState;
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
        }
    }

    private static volatile TelemetryBridgeListener bridgeListener;
    private static volatile GnssForegroundService activeInstance;
    private static volatile boolean appInBackground = false;
    private static volatile String currentConnectionState = "disconnected";

    // Persistent Blackbox & Telemetry metrics across service lifecycle
    private static final Object TELEMETRY_LOCK = new Object();
    private static final ArrayDeque<BlackboxEvent> blackboxEvents = new ArrayDeque<>();
    private static final ArrayDeque<Long> rxTimestamps = new ArrayDeque<>();
    private static final ArrayDeque<Long> injectTimestamps = new ArrayDeque<>();
    private static volatile long maxPacketGapMs = 0L;
    private static volatile long prevPositionPacketMs = 0L;
    private static final AtomicLong droppedDelayedPackets = new AtomicLong(0L);
    private static final AtomicLong ggaPacketCount = new AtomicLong(0L);
    private static final AtomicLong rmcPacketCount = new AtomicLong(0L);
    private static final AtomicLong filteredSpikeCount = new AtomicLong(0L);
    private static volatile long lastDropLogTimeMs = 0L;
    private static volatile long lastSpikeLogTimeMs = 0L;

    // Static snapshot fields so UI can always query latest values on resume
    private static volatile double snapLat = Double.NaN;
    private static volatile double snapLon = Double.NaN;
    private static volatile String snapGnssTime = "--:--:--.---";
    private static volatile String snapInjectedTime = "--:--:--.---";
    private static volatile long snapMockLatencyMs = 0L;
    private static volatile boolean snapHasFix = false;
    private static volatile int snapFixQuality = 0;
    private static volatile String snapFixQualityLabel = "SEM FIX";
    private static volatile double snapSpeedMps = 0.0;
    private static volatile double snapBearingDeg = 0.0;
    private static volatile double snapAltMsl = 0.0;
    private static volatile double snapGeoidSep = 0.0;
    private static volatile double snapEllipsoidalAlt = 0.0;
    private static volatile double snapHdop = 0.0;
    private static volatile double snapAccuracyM = 0.0;
    private static volatile int snapTotalSats = 0;
    private static volatile int snapGpsSats = 0;
    private static volatile int snapGlonassSats = 0;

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
            ggaPacketCount.set(0L);
            rmcPacketCount.set(0L);
            filteredSpikeCount.set(0L);
            lastDropLogTimeMs = 0L;
            lastSpikeLogTimeMs = 0L;
            resetLiveSnapshotValues();
        }
    }

    private static void resetLiveSnapshotValues() {
        snapLat = Double.NaN;
        snapLon = Double.NaN;
        snapGnssTime = "--:--:--.---";
        snapInjectedTime = "--:--:--.---";
        snapMockLatencyMs = 0L;
        snapHasFix = false;
        snapFixQuality = 0;
        snapFixQualityLabel = "SEM FIX";
        snapSpeedMps = 0.0;
        snapBearingDeg = 0.0;
        snapAltMsl = 0.0;
        snapGeoidSep = 0.0;
        snapEllipsoidalAlt = 0.0;
        snapHdop = 0.0;
        snapAccuracyM = 0.0;
        snapTotalSats = 0;
        snapGpsSats = 0;
        snapGlonassSats = 0;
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
        return new TelemetrySnapshot(
            currentConnectionState,
            snapLat,
            snapLon,
            snapGnssTime,
            snapInjectedTime,
            snapMockLatencyMs,
            snapHasFix,
            snapFixQuality,
            snapFixQualityLabel,
            effectiveHz,
            snapSpeedMps * 3.6,
            snapSpeedMps,
            snapBearingDeg,
            snapEllipsoidalAlt,
            snapAltMsl,
            snapGeoidSep,
            snapHdop,
            snapAccuracyM,
            snapTotalSats,
            snapGpsSats,
            snapGlonassSats,
            ggaPacketCount.get(),
            rmcPacketCount.get(),
            droppedDelayedPackets.get()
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
    private volatile long lastAlarmTimeMs = 0L;
    private volatile long lastUiEmitMs = 0L;
    private volatile boolean hadValidFix = false;

    private BluetoothSocket btSocket;
    private Thread readerThread;
    private ScheduledExecutorService watchdogExecutor;
    private PowerManager.WakeLock wakeLock;
    private WifiManager.WifiLock wifiLock;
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
    private volatile int lastTotalSats = 0;
    private volatile int lastGpsSats = 0;
    private volatile int lastGlonassSats = 0;
    private volatile int lastGsaMode = 0;

    // GNSS UTC vs System Mock clock tracking
    private volatile int gnssYear = -1;
    private volatile int gnssMonth = -1;
    private volatile int gnssDay = -1;
    private volatile long lastGnssEpochMs = 0L;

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
            synchronized (TELEMETRY_LOCK) {
                resetLiveSnapshotValues();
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
        logBlackboxEvent("CONNECT", "Iniciando conexão SPP Zero-Lag com " + address + " (Watchdog 3000ms).");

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
        hadValidFix = false;
        resetKinematicAnchor();

        new Thread(() -> {
            try {
                acquireRallyWakeLock();
                openSppSocketAndStartLoop(adapter, address);

                BluetoothDevice device = adapter.getRemoteDevice(address);
                activeDeviceName = device.getName() != null ? device.getName() : address;
                currentConnectionState = "connected";

                updateNotificationText(
                    "PitStop GNSS Pro · " + activeDeviceName,
                    "Provedor 10 Hz Zero-Lag ativo"
                );
                startWatchdog();
                emitState("connected", "spp_ready");
                emitConnectResult(true, activeDeviceName, null);
            } catch (Exception e) {
                shouldMaintainConnection.set(false);
                currentConnectionState = "disconnected";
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

        // Skip $PMTK220,100*2F on Garmin / GLO devices to prevent initial buffer stalls
        if (lowerName.contains("garmin") || lowerName.contains("glo")) {
            logBlackboxEvent("CONNECT", "Receptor Garmin/GLO detectado: comando $PMTK220 omitido para evitar engasgos no buffer.");
        } else {
            try {
                OutputStream rawOut = btSocket.getOutputStream();
                rawOut.write("$PMTK220,100*2F\r\n".getBytes(StandardCharsets.US_ASCII));
                rawOut.flush();
                logBlackboxEvent("CONNECT", "Comando 10 Hz ($PMTK220,100*2F) enviado via Bluetooth SPP.");
            } catch (Exception cmdErr) {
                logBlackboxEvent("FALLBACK", "Aviso ao enviar comando 10 Hz: " + cmdErr.getMessage());
            }
        }

        enableMockProviders();
        synchronized (TELEMETRY_LOCK) {
            prevPositionPacketMs = 0L;
        }
        lastPacketTimeMs = System.currentTimeMillis();
        isRunning.set(true);
        startNmeaReaderLoop();
    }

    private void resetKinematicAnchor() {
        lastInjectedLat = Double.NaN;
        lastInjectedLon = Double.NaN;
        lastInjectedAtMs = 0L;
    }

    /**
     * Real Zero-Lag 10 Hz NMEA reader over BufferedReader:
     * - Drains ALL queued lines on every read cycle via while (reader.ready())
     * - Discards superseded backlog lines and processes ONLY the latest valid GGA + RMC pair
     * - Applies Kinematic Sanity Filter (> 260 km/h or impossible jump) before Mock injection
     * - Suspends 100% of WebView IPC when minimized, throttles foreground UI snapshots to 500 ms (2 Hz)
     */
    private void startNmeaReaderLoop() {
        readerThread = new Thread(() -> {
            Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO);
            try {
                BufferedReader reader = new BufferedReader(
                    new InputStreamReader(btSocket.getInputStream(), StandardCharsets.US_ASCII),
                    4096
                );

                while (isRunning.get()) {
                    String firstLine = reader.readLine();
                    if (firstLine == null) {
                        break;
                    }

                    long cycleNowMs = System.currentTimeMillis();
                    lastPacketTimeMs = cycleNowMs;

                    String latestGga = null;
                    String latestRmc = null;
                    String latestGpgsa = null;
                    String latestGlgsa = null;
                    List<String> latestGngsaList = null;
                    int cycleSuperseded = 0;

                    String firstTrimmed = firstLine.trim();
                    if (firstTrimmed.startsWith("$")) {
                        String tag = extractSentenceTag(firstTrimmed);
                        String hdr = extractHeader(firstTrimmed);
                        if ("GGA".equals(tag)) {
                            ggaPacketCount.incrementAndGet();
                            latestGga = firstTrimmed;
                        } else if ("RMC".equals(tag)) {
                            rmcPacketCount.incrementAndGet();
                            latestRmc = firstTrimmed;
                        } else if ("GPGSA".equals(hdr)) {
                            latestGpgsa = firstTrimmed;
                        } else if ("GLGSA".equals(hdr)) {
                            latestGlgsa = firstTrimmed;
                        } else if ("GNGSA".equals(hdr)) {
                            latestGngsaList = new ArrayList<>(4);
                            latestGngsaList.add(firstTrimmed);
                        }
                    }

                    // Immediate drain of ALL pending lines in BufferedReader so queue stays at ZERO
                    while (isRunning.get() && reader.ready()) {
                        String queued = reader.readLine();
                        if (queued == null) {
                            isRunning.set(false);
                            break;
                        }
                        String trimmed = queued.trim();
                        if (!trimmed.startsWith("$")) {
                            continue;
                        }
                        String tag = extractSentenceTag(trimmed);
                        String hdr = extractHeader(trimmed);
                        if ("GGA".equals(tag)) {
                            ggaPacketCount.incrementAndGet();
                            if (latestGga != null) {
                                cycleSuperseded++;
                            }
                            latestGga = trimmed;
                        } else if ("RMC".equals(tag)) {
                            rmcPacketCount.incrementAndGet();
                            if (latestRmc != null) {
                                cycleSuperseded++;
                            }
                            latestRmc = trimmed;
                        } else if ("GPGSA".equals(hdr)) {
                            latestGpgsa = trimmed;
                        } else if ("GLGSA".equals(hdr)) {
                            latestGlgsa = trimmed;
                        } else if ("GNGSA".equals(hdr)) {
                            if (latestGngsaList == null) {
                                latestGngsaList = new ArrayList<>(4);
                            }
                            latestGngsaList.add(trimmed);
                        }
                    }

                    if (cycleSuperseded > 0) {
                        droppedDelayedPackets.addAndGet(cycleSuperseded);
                        long nowDrop = System.currentTimeMillis();
                        if (nowDrop - lastDropLogTimeMs > 3000L) {
                            lastDropLogTimeMs = nowDrop;
                            logBlackboxEvent(
                                "DROP",
                                "Drenagem imediata descartou " + cycleSuperseded + " pacote(s) antigo(s) para manter Zero-Lag."
                            );
                        }
                    }

                    if (latestGpgsa != null) {
                        parseGsaSentence(latestGpgsa);
                    }
                    if (latestGlgsa != null) {
                        parseGsaSentence(latestGlgsa);
                    }
                    if (latestGngsaList != null) {
                        for (String gngsa : latestGngsaList) {
                            parseGsaSentence(gngsa);
                        }
                    }

                    boolean updatedPosition = false;
                    if (latestRmc != null) {
                        if (parseRmcSentence(latestRmc, cycleNowMs)) {
                            updatedPosition = true;
                        }
                    }
                    if (latestGga != null) {
                        if (parseGgaSentence(latestGga, cycleNowMs)) {
                            updatedPosition = true;
                        }
                    }

                    long injectNowMs = System.currentTimeMillis();
                    if (updatedPosition && lastFixQuality > 0) {
                        recordRxPacket(injectNowMs);
                        pushMockLocation(injectNowMs);
                    } else if (updatedPosition && snapHasFix) {
                        // Valid RMC 'A' received before first GGA quality field
                        recordRxPacket(injectNowMs);
                        pushMockLocation(injectNowMs);
                    }

                    // 2 Hz UI decoupling when foregrounded, 0 IPC when minimized
                    if (!appInBackground && (injectNowMs - lastUiEmitMs >= UI_EMIT_INTERVAL_MS)) {
                        lastUiEmitMs = injectNowMs;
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

    private String extractHeader(String sentence) {
        int comma = sentence.indexOf(',');
        if (comma <= 1) return "";
        return sentence.substring(1, comma).toUpperCase(Locale.US);
    }

    private String extractSentenceTag(String sentence) {
        String hdr = extractHeader(sentence);
        return hdr.length() >= 5 ? hdr.substring(2) : "";
    }

    private void startWatchdog() {
        stopWatchdog();
        watchdogExecutor = Executors.newSingleThreadScheduledExecutor();
        watchdogExecutor.scheduleWithFixedDelay(() -> {
            if (!shouldMaintainConnection.get() || activeDeviceAddress == null) return;
            if (isReconnecting.get()) return;

            long now = System.currentTimeMillis();
            long elapsed = now - lastPacketTimeMs;

            if (!isRunning.get() || (lastPacketTimeMs > 0 && elapsed > WATCHDOG_TIMEOUT_MS)) {
                playNativeAlertBeep(now);
                triggerAutoReconnect(elapsed);
            }
        }, 600, 350, TimeUnit.MILLISECONDS);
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
                    "Queda real SPP detectada (sem dados há " + gapMs + " ms). Reconectando..."
                );
                emitState("reconnecting", "watchdog_3000ms");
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

    private boolean parseRmcSentence(String sentence, long nowMs) {
        int star = sentence.indexOf('*');
        String body = star > 0 ? sentence.substring(1, star) : sentence.substring(1);
        String[] parts = body.split(",", -1);
        if (parts.length < 10) return false;

        if (!parts[9].isEmpty() && parts[9].length() >= 6) {
            parseNmeaDate(parts[9]);
        }
        if (!parts[1].isEmpty()) {
            updateGnssTimestamp(parts[1], nowMs);
        }

        if ("A".equals(parts[2])) {
            hadValidFix = true;
            snapHasFix = true;
            if (lastFixQuality == 0) {
                lastFixQuality = 1;
                updateFixQualityLabel();
            }

            double lat = parseCoord(parts[3], parts[4]);
            double lon = parseCoord(parts[5], parts[6]);
            if (!Double.isNaN(lat) && !Double.isNaN(lon)) {
                lastLat = lat;
                lastLon = lon;
            }
            if (!parts[7].isEmpty()) {
                try {
                    double mps = Math.max(0.0, Double.parseDouble(parts[7]) * KNOTS_TO_MPS * odometerFactor);
                    if (mps <= MAX_VALID_SPEED_MPS) {
                        lastSpeedMps = mps;
                    } else {
                        filteredSpikeCount.incrementAndGet();
                        logSpikeFiltered("Velocidade impossível filtrada no RMC: " + String.format(Locale.US, "%.1f km/h", mps * 3.6), nowMs);
                        return false;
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
            return !Double.isNaN(lastLat) && !Double.isNaN(lastLon);
        } else if ("V".equals(parts[2])) {
            if (hadValidFix) {
                hadValidFix = false;
                snapHasFix = false;
                lastFixQuality = 0;
                snapFixQuality = 0;
                snapFixQualityLabel = "SEM FIX";
                resetKinematicAnchor();
                logBlackboxEvent("FIX_LOST", "RMC reportou status V (Fix GPS perdido).");
                playNativeAlertBeep(nowMs);
            }
        }
        return false;
    }

    private boolean parseGgaSentence(String sentence, long nowMs) {
        int star = sentence.indexOf('*');
        String body = star > 0 ? sentence.substring(1, star) : sentence.substring(1);
        String[] parts = body.split(",", -1);
        if (parts.length < 10) return false;

        if (!parts[1].isEmpty()) {
            updateGnssTimestamp(parts[1], nowMs);
        }

        if (!parts[6].isEmpty()) {
            try {
                int qual = Integer.parseInt(parts[6]);
                if (qual > 0) {
                    hadValidFix = true;
                    snapHasFix = true;
                } else if (hadValidFix || lastFixQuality > 0) {
                    hadValidFix = false;
                    snapHasFix = false;
                    resetKinematicAnchor();
                    logBlackboxEvent("FIX_LOST", "GGA reportou qualidade 0 (Sem Fix).");
                    playNativeAlertBeep(nowMs);
                }
                lastFixQuality = qual;
                updateFixQualityLabel();
            } catch (NumberFormatException ignored) {}
        }

        if (!parts[7].isEmpty()) {
            try {
                lastTotalSats = Integer.parseInt(parts[7]);
                snapTotalSats = lastTotalSats;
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
            return !Double.isNaN(lastLat) && !Double.isNaN(lastLon);
        }
        return false;
    }

    private void parseGsaSentence(String sentence) {
        int star = sentence.indexOf('*');
        String body = star > 0 ? sentence.substring(1, star) : sentence.substring(1);
        String[] parts = body.split(",", -1);
        if (parts.length < 18) return;

        String header = parts[0].toUpperCase(Locale.US);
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
            snapGpsSats = gpsCount;
        } else if ("GL".equals(talker) || sysId == 2) {
            lastGlonassSats = glonassCount;
            snapGlonassSats = glonassCount;
        } else if ("GN".equals(talker)) {
            if (gpsCount > 0) {
                lastGpsSats = gpsCount;
                snapGpsSats = gpsCount;
            }
            if (glonassCount > 0) {
                lastGlonassSats = glonassCount;
                snapGlonassSats = glonassCount;
            }
        }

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

    private void updateFixQualityLabel() {
        snapFixQuality = lastFixQuality;
        if (lastFixQuality <= 0) {
            snapFixQualityLabel = "SEM FIX";
        } else if (lastFixQuality == 2) {
            snapFixQualityLabel = "DGPS / SBAS";
        } else if (lastFixQuality == 4 || lastFixQuality == 5) {
            snapFixQualityLabel = "RTK";
        } else if (lastGsaMode == 2) {
            snapFixQualityLabel = "NORMAL 2D";
        } else {
            snapFixQualityLabel = "NORMAL 3D";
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

    private void updateGnssTimestamp(String rawUtc, long nowMs) {
        if (rawUtc == null || rawUtc.length() < 6) return;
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

            lastGnssEpochMs = epoch;
            snapGnssTime = formatLocalTimeMs(epoch);
        } catch (Exception ignored) {}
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

    private void pushMockLocation(long nowMs) {
        if (Double.isNaN(lastLat) || Double.isNaN(lastLon)) return;

        // Kinematic Sanity Filter #1: reject impossible speeds (> 260 km/h)
        if ((lastSpeedMps * 3.6) > MAX_VALID_SPEED_KMH) {
            filteredSpikeCount.incrementAndGet();
            logSpikeFiltered(
                "Filtro anti-picos rejeitou velocidade > 260 km/h (" + String.format(Locale.US, "%.1f", lastSpeedMps * 3.6) + " km/h).",
                nowMs
            );
            return;
        }

        // Kinematic Sanity Filter #2: reject impossible instantaneous position jumps
        if (lastInjectedAtMs > 0L && !Double.isNaN(lastInjectedLat) && !Double.isNaN(lastInjectedLon)) {
            double dtSec = Math.max(0.05, (nowMs - lastInjectedAtMs) / 1000.0);
            if (dtSec <= 3.0) {
                float[] distRes = new float[1];
                Location.distanceBetween(lastInjectedLat, lastInjectedLon, lastLat, lastLon, distRes);
                double jumpMeters = distRes[0];
                // At 260 km/h (72.2 m/s), 100ms displacement is 7.2m; allow up to 18m + 80 m/s * dt for normal GNSS jitter
                double maxAllowedMeters = Math.max(18.0, 80.0 * dtSec);
                if (jumpMeters > maxAllowedMeters) {
                    filteredSpikeCount.incrementAndGet();
                    logSpikeFiltered(
                        String.format(Locale.US, "Filtro anti-picos descartou salto impossível (%.1fm em %.0fms).", jumpMeters, dtSec * 1000.0),
                        nowMs
                    );
                    return;
                }
            }
        }

        LocationManager lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) return;

        double ellipsoidalAlt = lastAltMsl + lastGeoidSep;
        double accFactor = (lastFixQuality == 2) ? 1.8 : 2.5;
        float horizontalAccuracy = (float) Math.max(0.5, lastHdop * accFactor);
        double effectiveVdop = (lastVdop > 0.0) ? lastVdop : lastHdop;
        float verticalAccuracy = (float) Math.max(0.5, effectiveVdop * 2.5);

        long elapsedNanos = SystemClock.elapsedRealtimeNanos();
        boolean injectedAny = false;

        for (String provider : getTargetProviders(lm)) {
            try {
                Location loc = new Location(provider);
                loc.setLatitude(lastLat);
                loc.setLongitude(lastLon);
                loc.setAltitude(ellipsoidalAlt);
                loc.setSpeed((float) lastSpeedMps);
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
                injectedAny = true;
            } catch (Exception ignored) {}
        }

        if (injectedAny) {
            recordInjectPacket(nowMs);
            lastInjectedLat = lastLat;
            lastInjectedLon = lastLon;
            lastInjectedAtMs = nowMs;

            // Update authoritative live telemetry snapshot
            snapLat = lastLat;
            snapLon = lastLon;
            snapAltMsl = lastAltMsl;
            snapGeoidSep = lastGeoidSep;
            snapEllipsoidalAlt = ellipsoidalAlt;
            snapSpeedMps = lastSpeedMps;
            snapBearingDeg = lastBearing;
            snapHdop = lastHdop;
            snapAccuracyM = horizontalAccuracy;
            snapInjectedTime = formatLocalTimeMs(nowMs);
            if (lastGnssEpochMs > 0L) {
                snapMockLatencyMs = nowMs - lastGnssEpochMs;
            }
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
