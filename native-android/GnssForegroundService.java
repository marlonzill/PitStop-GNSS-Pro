package com.pitstop.gnss;

import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.BluetoothSocket;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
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

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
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
    public static final String EXTRA_STATIC_HOLD = "staticHoldEnabled";
    public static final String EXTRA_ODOMETER_FACTOR = "odometerFactor";
    public static final String EXTRA_SOUND_ALERT = "soundAlertEnabled";

    private static final String CHANNEL_ID = "pitstop_gnss_channel";
    private static final int NOTIFICATION_ID = 1042;
    private static final UUID SPP_UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");
    private static final double KNOTS_TO_MPS = 0.514444444;
    private static final double STATIC_HOLD_THRESHOLD_KMH = 1.2;
    private static final long STATIC_HOLD_DWELL_MS = 2000L;

    // Watchdog raised to 3000ms for Android 15/16 (One UI 8.5) Bluetooth micro-pause tolerance
    private static final long WATCHDOG_TIMEOUT_MS = 3000L;
    private static final long SIGNAL_ALARM_TIMEOUT_MS = 3000L;
    private static final long ALARM_COOLDOWN_MS = 2500L;
    private static final int QUEUE_FLUSH_THRESHOLD_BYTES = 1024;
    private static final int MAX_BLACKBOX_EVENTS = 120;

    // Bluetooth Battery Service (0x180F) & Battery Level Characteristic (0x2A19)
    private static final UUID BATTERY_SERVICE_UUID = UUID.fromString("0000180F-0000-1000-8000-00805F9B34FB");
    private static final UUID BATTERY_LEVEL_CHAR_UUID = UUID.fromString("00002A19-0000-1000-8000-00805F9B34FB");
    private static final String ACTION_BT_BATTERY_LEVEL_CHANGED = "android.bluetooth.device.action.BATTERY_LEVEL_CHANGED";
    private static final String EXTRA_BT_BATTERY_LEVEL = "android.bluetooth.device.extra.BATTERY_LEVEL";
    private static final int LOW_BATTERY_THRESHOLD_PERCENT = 20;
    private static final long LOW_BATTERY_ALARM_COOLDOWN_MS = 60000L;

    public interface TelemetryBridgeListener {
        void onNmeaLine(String sentence, long timestampMs);
        void onConnectionState(String state, String reason);
        void onConnectResult(boolean connected, String deviceName, String errorMessage);
        void onReceiverBattery(int percent, String status, boolean isLow, String source, double tempC);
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
        public final long watchdogTimeoutMs;
        public final boolean isBackgroundMode;
        public final int receiverBatteryPercent;
        public final String receiverBatteryStatus;
        public final boolean receiverBatteryLow;
        public final String receiverBatterySource;
        public final double receiverTempC;
        public final List<BlackboxEvent> events;

        public BlackboxSnapshot(
            String deviceModel,
            String androidVersion,
            double garminRxHz,
            double androidInjectHz,
            long maxPacketGapMs,
            long droppedPackets,
            long watchdogTimeoutMs,
            boolean isBackgroundMode,
            int receiverBatteryPercent,
            String receiverBatteryStatus,
            boolean receiverBatteryLow,
            String receiverBatterySource,
            double receiverTempC,
            List<BlackboxEvent> events
        ) {
            this.deviceModel = deviceModel;
            this.androidVersion = androidVersion;
            this.garminRxHz = garminRxHz;
            this.androidInjectHz = androidInjectHz;
            this.maxPacketGapMs = maxPacketGapMs;
            this.droppedPackets = droppedPackets;
            this.watchdogTimeoutMs = watchdogTimeoutMs;
            this.isBackgroundMode = isBackgroundMode;
            this.receiverBatteryPercent = receiverBatteryPercent;
            this.receiverBatteryStatus = receiverBatteryStatus;
            this.receiverBatteryLow = receiverBatteryLow;
            this.receiverBatterySource = receiverBatterySource;
            this.receiverTempC = receiverTempC;
            this.events = events;
        }
    }

    private static volatile TelemetryBridgeListener bridgeListener;
    private static volatile GnssForegroundService activeInstance;
    private static volatile boolean appInBackground = false;

    // Persistent Blackbox state across service lifecycle so post-disconnect inspection remains intact
    private static final Object BLACKBOX_LOCK = new Object();
    private static final ArrayDeque<BlackboxEvent> blackboxEvents = new ArrayDeque<>();
    private static final ArrayDeque<Long> rxTimestamps = new ArrayDeque<>();
    private static final ArrayDeque<Long> injectTimestamps = new ArrayDeque<>();
    private static volatile long maxPacketGapMs = 0L;
    private static volatile long prevPositionPacketMs = 0L;
    private static final AtomicLong droppedDelayedPackets = new AtomicLong(0L);
    private static volatile long lastDropLogTimeMs = 0L;

    private static volatile int receiverBatteryPercent = -1;
    private static volatile String receiverBatteryStatus = "unknown";
    private static volatile boolean receiverBatteryLow = false;
    private static volatile String receiverBatterySource = "";
    private static volatile double receiverTempC = Double.NaN;
    private static volatile long lastLowBatteryAlarmMs = 0L;

    public static void setBridgeListener(TelemetryBridgeListener listener) {
        bridgeListener = listener;
    }

    public static void setAppInBackground(boolean inBackground) {
        appInBackground = inBackground;
    }

    public static void updateLiveOptions(boolean staticHold, double odometerFactor, boolean soundAlert) {
        GnssForegroundService svc = activeInstance;
        if (svc != null) {
            svc.staticHoldEnabled = staticHold;
            if (!staticHold) {
                svc.lowSpeedSinceMs = 0L;
            }
            svc.odometerFactor = odometerFactor;
            svc.soundAlertEnabled = soundAlert;
        }
    }

    public static void resetBlackboxMetrics() {
        synchronized (BLACKBOX_LOCK) {
            blackboxEvents.clear();
            rxTimestamps.clear();
            injectTimestamps.clear();
            maxPacketGapMs = 0L;
            prevPositionPacketMs = 0L;
            droppedDelayedPackets.set(0L);
            lastDropLogTimeMs = 0L;
            receiverBatteryPercent = -1;
            receiverBatteryStatus = "unknown";
            receiverBatteryLow = false;
            receiverBatterySource = "";
            receiverTempC = Double.NaN;
            lastLowBatteryAlarmMs = 0L;
        }
    }

    private static void logBlackboxEvent(String type, String message) {
        String ts = new SimpleDateFormat("HH:mm:ss.SSS", Locale.US).format(new Date());
        synchronized (BLACKBOX_LOCK) {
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
        int batPct;
        String batStatus;
        boolean batLow;
        String batSource;
        double tempC;
        List<BlackboxEvent> eventsCopy;

        synchronized (BLACKBOX_LOCK) {
            while (!rxTimestamps.isEmpty() && rxTimestamps.peekFirst() <= cutoff) {
                rxTimestamps.removeFirst();
            }
            while (!injectTimestamps.isEmpty() && injectTimestamps.peekFirst() <= cutoff) {
                injectTimestamps.removeFirst();
            }
            rxHz = computeRateHz(rxTimestamps);
            injectHz = computeRateHz(injectTimestamps);
            maxGap = maxPacketGapMs;
            batPct = receiverBatteryPercent;
            batStatus = receiverBatteryStatus;
            batLow = receiverBatteryLow;
            batSource = receiverBatterySource;
            tempC = receiverTempC;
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
            WATCHDOG_TIMEOUT_MS,
            appInBackground,
            batPct,
            batStatus,
            batLow,
            batSource,
            tempC,
            eventsCopy
        );
    }

    private static double computeRateHz(ArrayDeque<Long> stamps) {
        // Exact frequency of position sentences processed/injected in the last 1000 ms (decoupled from UI)
        return (double) stamps.size();
    }

    private static void recordRxPacket(long nowMs) {
        long cutoff = nowMs - 1000L;
        synchronized (BLACKBOX_LOCK) {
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
        synchronized (BLACKBOX_LOCK) {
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
    private volatile boolean hadValidFix = false;

    private BluetoothSocket btSocket;
    private BluetoothGatt batteryGatt;
    private BroadcastReceiver batteryBroadcastReceiver;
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

    private volatile boolean staticHoldEnabled = false;
    private volatile double odometerFactor = 1.0;
    private volatile boolean soundAlertEnabled = true;
    private volatile boolean hasStableFix = false;
    private volatile long lowSpeedSinceMs = 0L;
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
            logBlackboxEvent("DISCONNECT", "Desconexão solicitada pelo usuário. GPS interno restaurado.");
            emitState("disconnected", "user_requested");
            stopForegroundCompat();
            stopSelf();
            return START_NOT_STICKY;
        }

        if (ACTION_START.equals(action)) {
            String address = intent.getStringExtra(EXTRA_ADDRESS);
            staticHoldEnabled = intent.getBooleanExtra(EXTRA_STATIC_HOLD, false);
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
            try {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
            } catch (SecurityException se) {
                // Safe fallback if OEM restricts foregroundServiceType before permission completes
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
        resetBlackboxMetrics();
        logBlackboxEvent("CONNECT", "Iniciando conexão SPP com " + address + " (Watchdog 3000ms).");

        BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
        if (adapter == null) {
            logBlackboxEvent("ERROR", "Adaptador Bluetooth indisponível.");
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
                registerBatteryBroadcastReceiver();
                queryBluetoothBatteryAsync(device);
                startWatchdog();
                emitState("connected", "spp_ready");
                emitConnectResult(true, activeDeviceName, null);
            } catch (Exception e) {
                shouldMaintainConnection.set(false);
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

        // 2. Fallback: Insecure RFCOMM SPP (common on Android 15/16 One UI 8.5 & Garmin GLO 2)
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
        btSocket = connectWithFallbacks(device);

        // Force 10 Hz NMEA output rate immediately upon opening SPP OutputStream
        try {
            OutputStream rawOut = btSocket.getOutputStream();
            rawOut.write("$PMTK220,100*2F\r\n".getBytes(StandardCharsets.US_ASCII));
            rawOut.flush();
            logBlackboxEvent("CONNECT", "Comando 10 Hz ($PMTK220,100*2F) enviado via Bluetooth SPP.");
        } catch (Exception cmdErr) {
            logBlackboxEvent("FALLBACK", "Aviso ao enviar comando 10 Hz: " + cmdErr.getMessage());
        }

        enableMockProviders();
        hasStableFix = false;
        lowSpeedSinceMs = 0L;
        synchronized (BLACKBOX_LOCK) {
            prevPositionPacketMs = 0L;
        }
        lastPacketTimeMs = System.currentTimeMillis();
        isRunning.set(true);
        startNmeaReaderLoop();
    }

    /**
     * Zero-lag 10 Hz NMEA reader directly over InputStream.
     * - Flushes stale queued bytes whenever in.available() > 1024 to keep instant position at stops.
     * - Completely suppresses WebView notifyListeners when appInBackground == true.
     */
    private void startNmeaReaderLoop() {
        readerThread = new Thread(() -> {
            Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO);
            final byte[] scratch = new byte[4096];
            final ByteArrayOutputStream lineBuffer = new ByteArrayOutputStream(256);

            try {
                InputStream rawIn = btSocket.getInputStream();
                while (isRunning.get()) {
                    // Instant Queue Flush if backlog > 1024 bytes
                    int available = rawIn.available();
                    if (available > QUEUE_FLUSH_THRESHOLD_BYTES) {
                        int toDrain = available - 512;
                        long discardedCount = 0;
                        while (toDrain > 0 && isRunning.get()) {
                            int chunk = Math.min(scratch.length, toDrain);
                            int read = rawIn.read(scratch, 0, chunk);
                            if (read <= 0) break;
                            for (int i = 0; i < read; i++) {
                                if (scratch[i] == '\n') discardedCount++;
                            }
                            toDrain -= read;
                        }
                        // Discard partial line fragment up to next newline so next sentence starts cleanly at '$'
                        int b;
                        while (isRunning.get() && (b = rawIn.read()) != -1) {
                            if (b == '\n') {
                                discardedCount++;
                                break;
                            }
                        }
                        lineBuffer.reset();
                        if (discardedCount > 0) {
                            droppedDelayedPackets.addAndGet(discardedCount);
                            long nowDrop = System.currentTimeMillis();
                            if (nowDrop - lastDropLogTimeMs > 3000L) {
                                lastDropLogTimeMs = nowDrop;
                                logBlackboxEvent(
                                    "DROP",
                                    "Fila > 1024B limpa: " + discardedCount + " pacote(s) atrasado(s) descartado(s)."
                                );
                            }
                        }
                    }

                    int nextByte = rawIn.read();
                    if (nextByte == -1) {
                        break;
                    }
                    if (nextByte == '\r') {
                        continue;
                    }
                    if (nextByte == '\n') {
                        if (lineBuffer.size() > 0) {
                            String trimmed = new String(
                                lineBuffer.toByteArray(),
                                StandardCharsets.US_ASCII
                            ).trim();
                            lineBuffer.reset();

                            if (trimmed.startsWith("$")) {
                                long now = System.currentTimeMillis();
                                lastPacketTimeMs = now;

                                // Always parse & inject Mock Location at true 10 Hz even in background
                                parseAndInjectMock(trimmed, now);

                                // Pure Background Mode: suspend all WebView notifyListeners when minimized
                                if (!appInBackground) {
                                    TelemetryBridgeListener listener = bridgeListener;
                                    if (listener != null) {
                                        listener.onNmeaLine(trimmed, now);
                                    }
                                }
                            }
                        }
                    } else if (lineBuffer.size() < 512) {
                        lineBuffer.write(nextByte);
                    } else {
                        lineBuffer.reset();
                    }
                }
            } catch (Exception e) {
                if (shouldMaintainConnection.get()) {
                    logBlackboxEvent("ERROR", "Erro de leitura SPP: " + e.getMessage());
                }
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

            if (soundAlertEnabled && lastPacketTimeMs > 0 && elapsed > SIGNAL_ALARM_TIMEOUT_MS) {
                playSafetyAlarmBeep(now);
            }

            if (isReconnecting.get()) return;
            if (!isRunning.get() || elapsed > WATCHDOG_TIMEOUT_MS) {
                triggerAutoReconnect(elapsed);
            }
        }, 500, 300, TimeUnit.MILLISECONDS);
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
    private void triggerAutoReconnect(long gapMs) {
        if (!isReconnecting.compareAndSet(false, true)) return;

        new Thread(() -> {
            try {
                logBlackboxEvent(
                    "WATCHDOG",
                    "Watchdog 3000ms acionado (silêncio de " + gapMs + " ms). Reconectando..."
                );
                emitState("reconnecting", "watchdog_3000ms");
                closeSocketOnly();

                BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
                if (adapter != null && shouldMaintainConnection.get() && activeDeviceAddress != null) {
                    openSppSocketAndStartLoop(adapter, activeDeviceAddress);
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

    private void parseAndInjectMock(String sentence, long nowMs) {
        int star = sentence.indexOf('*');
        String body = star > 0 ? sentence.substring(1, star) : sentence.substring(1);
        String[] parts = body.split(",", -1);
        if (parts.length < 3) return;

        String type = parts[0].length() >= 5 ? parts[0].substring(2) : "";

        if ("RMC".equals(type) && parts.length >= 9) {
            if ("A".equals(parts[2])) {
                recordRxPacket(nowMs);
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
                pushMockLocation(nowMs);
            } else if ("V".equals(parts[2]) && hadValidFix) {
                hadValidFix = false;
                logBlackboxEvent("FIX_LOST", "RMC reportou status V (Fix GPS perdido).");
                if (soundAlertEnabled) {
                    playSafetyAlarmBeep(nowMs);
                }
            }
        } else if ("GGA".equals(type) && parts.length >= 10) {
            if (!parts[6].isEmpty()) {
                try {
                    int qual = Integer.parseInt(parts[6]);
                    if (qual > 0) {
                        hadValidFix = true;
                    } else if (lastFixQuality > 0) {
                        logBlackboxEvent("FIX_LOST", "GGA reportou qualidade 0 (Sem Fix).");
                        if (soundAlertEnabled) {
                            playSafetyAlarmBeep(nowMs);
                        }
                    }
                    lastFixQuality = qual;
                } catch (NumberFormatException ignored) {}
            }
            if (lastFixQuality > 0) {
                recordRxPacket(nowMs);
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
                pushMockLocation(nowMs);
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
        } else if ("PGRMT".equalsIgnoreCase(parts[0])) {
            double parsedTemp = Double.NaN;
            if (parts.length > 8 && !parts[8].isEmpty()) {
                try {
                    double t = Double.parseDouble(parts[8].trim());
                    if (t >= -40.0 && t <= 100.0) parsedTemp = t;
                } catch (NumberFormatException ignored) {}
            }
            String flag = parts.length > 5 ? parts[5].trim().toUpperCase(Locale.US) : "";
            Integer pctVal = parseBatteryPercentToken(flag);
            if (pctVal != null) {
                updateReceiverBattery(pctVal, pctVal < LOW_BATTERY_THRESHOLD_PERCENT ? "low" : "ok", "$PGRMT", parsedTemp);
            } else if ("L".equals(flag) || "LOW".equals(flag)) {
                updateReceiverBattery(-1, "low", "$PGRMT", parsedTemp);
            } else if ("R".equals(flag) || "OK".equals(flag)) {
                updateReceiverBattery(-1, "ok", "$PGRMT", parsedTemp);
            } else if (!Double.isNaN(parsedTemp)) {
                synchronized (BLACKBOX_LOCK) {
                    receiverTempC = parsedTemp;
                }
            }
        } else if ("PGRMB".equalsIgnoreCase(parts[0])) {
            for (int i = 1; i < parts.length; i++) {
                String token = parts[i].trim().toUpperCase(Locale.US);
                if (token.isEmpty()) continue;
                if (token.endsWith("%") || token.startsWith("BAT")) {
                    Integer pctVal = parseBatteryPercentToken(token.replace("BATTERY", "").replace("BAT", "").replace("=", "").replace(":", "").trim());
                    if (pctVal != null) {
                        updateReceiverBattery(pctVal, pctVal < LOW_BATTERY_THRESHOLD_PERCENT ? "low" : "ok", "$PGRMB", Double.NaN);
                        break;
                    }
                }
                if ("LOW".equals(token) || "LOW_BAT".equals(token) || (i >= 6 && "L".equals(token))) {
                    updateReceiverBattery(-1, "low", "$PGRMB", Double.NaN);
                    break;
                }
            }
        }
    }

    private Integer parseBatteryPercentToken(String raw) {
        if (raw == null || raw.isEmpty()) return null;
        String clean = raw.endsWith("%") ? raw.substring(0, raw.length() - 1).trim() : raw;
        if (clean.isEmpty()) return null;
        try {
            int val = Integer.parseInt(clean);
            if (val >= 0 && val <= 100) return val;
        } catch (NumberFormatException ignored) {}
        return null;
    }

    private void updateReceiverBattery(int newPercent, String newStatus, String source, double tempC) {
        boolean shouldNotify = false;
        boolean shouldBeepLow = false;
        int finalPct;
        String finalStatus;
        boolean finalLow;
        String finalSource;
        double finalTemp;

        synchronized (BLACKBOX_LOCK) {
            int prevPct = receiverBatteryPercent;
            boolean prevLow = receiverBatteryLow;
            String prevStatus = receiverBatteryStatus;

            if (!Double.isNaN(tempC)) {
                receiverTempC = tempC;
            }
            if (newPercent >= 0 && newPercent <= 100) {
                receiverBatteryPercent = newPercent;
                receiverBatteryLow = newPercent < LOW_BATTERY_THRESHOLD_PERCENT;
                receiverBatteryStatus = receiverBatteryLow ? "low" : "ok";
                receiverBatterySource = source;
            } else if ("low".equals(newStatus)) {
                receiverBatteryLow = true;
                receiverBatteryStatus = "low";
                receiverBatterySource = source;
            } else if ("ok".equals(newStatus)) {
                if (receiverBatteryPercent >= 0 && receiverBatteryPercent < LOW_BATTERY_THRESHOLD_PERCENT) {
                    receiverBatteryLow = true;
                    receiverBatteryStatus = "low";
                } else {
                    receiverBatteryLow = false;
                    receiverBatteryStatus = "ok";
                    if (receiverBatterySource.isEmpty()) {
                        receiverBatterySource = source;
                    }
                }
            }

            finalPct = receiverBatteryPercent;
            finalStatus = receiverBatteryStatus;
            finalLow = receiverBatteryLow;
            finalSource = receiverBatterySource;
            finalTemp = receiverTempC;

            if (prevPct != finalPct || prevLow != finalLow || !prevStatus.equals(finalStatus)) {
                shouldNotify = true;
            }

            if (finalLow) {
                long now = System.currentTimeMillis();
                if (!prevLow || (now - lastLowBatteryAlarmMs) >= LOW_BATTERY_ALARM_COOLDOWN_MS) {
                    lastLowBatteryAlarmMs = now;
                    shouldBeepLow = true;
                }
            }
        }

        if (shouldBeepLow) {
            String desc = finalPct >= 0 ? (finalPct + "%") : "flag Low Battery";
            logBlackboxEvent("BATTERY", "Alerta de bateria baixa no receptor GNSS (" + desc + " via " + finalSource + "). Conecte ao 12V.");
            if (soundAlertEnabled && toneGenerator != null) {
                try {
                    toneGenerator.startTone(ToneGenerator.TONE_PROP_ACK, 160);
                } catch (Exception ignored) {}
            }
        } else if (shouldNotify && finalPct >= 0 && ("BT Battery".equals(finalSource) || "GATT 0x180F".equals(finalSource))) {
            logBlackboxEvent("BATTERY", "Nível de bateria do receptor: " + finalPct + "% (" + finalSource + ").");
        }

        // Pure Background Mode: suspend notifyListeners when appInBackground == true
        if (shouldNotify && !appInBackground) {
            TelemetryBridgeListener listener = bridgeListener;
            if (listener != null) {
                listener.onReceiverBattery(finalPct, finalStatus, finalLow, finalSource, finalTemp);
            }
        }
    }

    @SuppressLint("MissingPermission")
    private void registerBatteryBroadcastReceiver() {
        unregisterBatteryBroadcastReceiver();
        batteryBroadcastReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (!ACTION_BT_BATTERY_LEVEL_CHANGED.equals(intent.getAction())) return;
                BluetoothDevice dev = intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE);
                if (dev == null || activeDeviceAddress == null || !activeDeviceAddress.equals(dev.getAddress())) {
                    return;
                }
                int level = intent.getIntExtra(EXTRA_BT_BATTERY_LEVEL, -1);
                if (level >= 0 && level <= 100) {
                    updateReceiverBattery(
                        level,
                        level < LOW_BATTERY_THRESHOLD_PERCENT ? "low" : "ok",
                        "BT Battery",
                        Double.NaN
                    );
                }
            }
        };
        try {
            IntentFilter filter = new IntentFilter(ACTION_BT_BATTERY_LEVEL_CHANGED);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(batteryBroadcastReceiver, filter, Context.RECEIVER_EXPORTED);
            } else {
                registerReceiver(batteryBroadcastReceiver, filter);
            }
        } catch (Exception ignored) {}
    }

    private void unregisterBatteryBroadcastReceiver() {
        if (batteryBroadcastReceiver != null) {
            try {
                unregisterReceiver(batteryBroadcastReceiver);
            } catch (Exception ignored) {}
            batteryBroadcastReceiver = null;
        }
    }

    @SuppressLint("MissingPermission")
    private void queryBluetoothBatteryAsync(BluetoothDevice device) {
        new Thread(() -> {
            try {
                Method getBat = device.getClass().getMethod("getBatteryLevel");
                Object raw = getBat.invoke(device);
                if (raw instanceof Integer) {
                    int lvl = (Integer) raw;
                    if (lvl >= 0 && lvl <= 100) {
                        updateReceiverBattery(
                            lvl,
                            lvl < LOW_BATTERY_THRESHOLD_PERCENT ? "low" : "ok",
                            "BT Battery",
                            Double.NaN
                        );
                        return;
                    }
                }
            } catch (Exception ignored) {}

            // Fallback: probe BLE GATT Battery Service (0000180F / 00002A19) if available
            try {
                probeGattBatteryService(device);
            } catch (Exception ignored) {}
        }, "PitStop-FGS-Battery").start();
    }

    @SuppressLint("MissingPermission")
    private void probeGattBatteryService(BluetoothDevice device) {
        closeBatteryGatt();
        BluetoothGattCallback gattCb = new BluetoothGattCallback() {
            @Override
            public void onConnectionStateChange(BluetoothGatt gatt, int status, int newState) {
                if (newState == BluetoothProfile.STATE_CONNECTED) {
                    gatt.discoverServices();
                } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                    closeBatteryGatt();
                }
            }

            @Override
            public void onServicesDiscovered(BluetoothGatt gatt, int status) {
                if (status != BluetoothGatt.GATT_SUCCESS) {
                    closeBatteryGatt();
                    return;
                }
                BluetoothGattService batService = gatt.getService(BATTERY_SERVICE_UUID);
                if (batService == null) {
                    closeBatteryGatt();
                    return;
                }
                BluetoothGattCharacteristic batChar = batService.getCharacteristic(BATTERY_LEVEL_CHAR_UUID);
                if (batChar == null) {
                    closeBatteryGatt();
                    return;
                }
                gatt.readCharacteristic(batChar);
            }

            @Override
            public void onCharacteristicRead(BluetoothGatt gatt, BluetoothGattCharacteristic characteristic, int status) {
                if (status == BluetoothGatt.GATT_SUCCESS && BATTERY_LEVEL_CHAR_UUID.equals(characteristic.getUuid())) {
                    Integer level = characteristic.getIntValue(BluetoothGattCharacteristic.FORMAT_UINT8, 0);
                    if (level != null && level >= 0 && level <= 100) {
                        updateReceiverBattery(
                            level,
                            level < LOW_BATTERY_THRESHOLD_PERCENT ? "low" : "ok",
                            "GATT 0x180F",
                            Double.NaN
                        );
                    }
                }
                closeBatteryGatt();
            }
        };

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            batteryGatt = device.connectGatt(this, false, gattCb, BluetoothDevice.TRANSPORT_AUTO);
        } else {
            batteryGatt = device.connectGatt(this, false, gattCb);
        }
    }

    @SuppressLint("MissingPermission")
    private void closeBatteryGatt() {
        BluetoothGatt gatt = batteryGatt;
        batteryGatt = null;
        if (gatt != null) {
            try {
                gatt.disconnect();
            } catch (Exception ignored) {}
            try {
                gatt.close();
            } catch (Exception ignored) {}
        }
    }

    private void pushMockLocation(long nowMs) {
        if (Double.isNaN(lastLat) || Double.isNaN(lastLon)) return;
        LocationManager lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) return;

        double ellipsoidalAlt = lastAltMsl + lastGeoidSep;
        double speedKmh = lastSpeedMps * 3.6;

        double injectLat;
        double injectLon;
        double injectAlt;
        double injectSpeedMps;

        boolean engageStaticHold = false;
        if (staticHoldEnabled && speedKmh < STATIC_HOLD_THRESHOLD_KMH) {
            if (lowSpeedSinceMs == 0L) {
                lowSpeedSinceMs = nowMs;
            } else if (hasStableFix && (nowMs - lowSpeedSinceMs) >= STATIC_HOLD_DWELL_MS) {
                engageStaticHold = true;
            }
        } else {
            lowSpeedSinceMs = 0L;
        }

        if (engageStaticHold) {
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

        long elapsedNanos = SystemClock.elapsedRealtimeNanos();
        boolean injectedAny = false;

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
                injectedAny = true;
            } catch (Exception ignored) {}
        }

        if (injectedAny) {
            recordInjectPacket(nowMs);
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
            unregisterBatteryBroadcastReceiver();
            closeBatteryGatt();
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
