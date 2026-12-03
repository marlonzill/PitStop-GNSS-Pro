package com.pitstop.gnss;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.AppOpsManager;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothSocket;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.location.Criteria;
import android.location.Location;
import android.location.LocationManager;
import android.location.provider.ProviderProperties;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.os.Process;
import android.os.SystemClock;
import android.provider.Settings;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(
    name = "GnssMockPlugin",
    permissions = {
        @Permission(
            alias = "location",
            strings = {
                Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.ACCESS_COARSE_LOCATION
            }
        ),
        @Permission(
            alias = "bluetooth",
            strings = {
                Manifest.permission.BLUETOOTH_CONNECT,
                Manifest.permission.BLUETOOTH_SCAN
            }
        )
    }
)
public class GnssMockPlugin extends Plugin {
    private static final UUID SPP_UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");
    private static final double KNOTS_TO_MPS = 0.514444444;
    private static final double STATIC_HOLD_THRESHOLD_KMH = 0.4;
    private static final long WATCHDOG_TIMEOUT_MS = 500L;

    private final AtomicBoolean isRunning = new AtomicBoolean(false);
    private final AtomicBoolean shouldMaintainConnection = new AtomicBoolean(false);
    private final AtomicBoolean isReconnecting = new AtomicBoolean(false);

    private volatile String activeDeviceAddress = null;
    private volatile long lastPacketTimeMs = 0L;

    private BluetoothSocket btSocket;
    private Thread readerThread;
    private ScheduledExecutorService watchdogExecutor;
    private PowerManager.WakeLock wakeLock;

    // 64-bit double precision GNSS state (zero float intermediate truncation)
    private volatile double lastLat = Double.NaN;
    private volatile double lastLon = Double.NaN;
    private volatile double lastAltMsl = 0.0;
    private volatile double lastGeoidSep = 0.0;
    private volatile double lastSpeedMps = 0.0;
    private volatile double lastBearing = 0.0;
    private volatile double lastHdop = 1.0;
    private volatile double lastVdop = 1.2;
    private volatile int lastFixQuality = 1;

    // Rally Precision / Calibration options
    private volatile boolean staticHoldEnabled = true;
    private volatile double odometerFactor = 1.0;
    private volatile boolean hasStableFix = false;
    private volatile double stableLat = Double.NaN;
    private volatile double stableLon = Double.NaN;
    private volatile double stableEllipsoidalAlt = 0.0;

    @PluginMethod
    public void getPairedDevices(PluginCall call) {
        BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
        JSObject result = new JSObject();
        JSArray devicesArray = new JSArray();

        if (adapter == null) {
            result.put("devices", devicesArray);
            call.resolve(result);
            return;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            ContextCompat.checkSelfPermission(getContext(), Manifest.permission.BLUETOOTH_CONNECT)
                != PackageManager.PERMISSION_GRANTED) {
            call.reject("Permissão BLUETOOTH_CONNECT necessária.");
            return;
        }

        @SuppressLint("MissingPermission")
        Set<BluetoothDevice> bonded = adapter.getBondedDevices();
        if (bonded != null) {
            for (BluetoothDevice device : bonded) {
                @SuppressLint("MissingPermission")
                String name = device.getName() != null ? device.getName() : "Dispositivo Bluetooth";
                String address = device.getAddress();
                String lower = name.toLowerCase();

                String deviceType = "generic";
                int maxRateHz = 1;
                if (lower.contains("garmin") || lower.contains("glo")) {
                    deviceType = "garmin";
                    maxRateHz = 10;
                } else if (lower.contains("racebox")) {
                    deviceType = "racebox";
                    maxRateHz = 25;
                } else if (lower.contains("qstarz")) {
                    deviceType = "qstarz";
                    maxRateHz = 10;
                }

                JSObject item = new JSObject();
                item.put("name", name);
                item.put("address", address);
                item.put("deviceType", deviceType);
                item.put("bonded", true);
                item.put("maxRateHz", maxRateHz);
                devicesArray.put(item);
            }
        }

        result.put("devices", devicesArray);
        call.resolve(result);
    }

    @PluginMethod
    public void requestPermissions(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            requestAllPermissions(call, "permissionsCallback");
        } else {
            requestPermissionForAlias("location", call, "permissionsCallback");
        }
    }

    @PermissionCallback
    private void permissionsCallback(PluginCall call) {
        boolean locOk = getPermissionState("location") == PermissionState.GRANTED;
        boolean btOk = Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
            getPermissionState("bluetooth") == PermissionState.GRANTED;

        JSObject res = new JSObject();
        res.put("bluetoothPermission", btOk);
        res.put("locationPermission", locOk);
        call.resolve(res);
    }

    @PluginMethod
    public void openDeveloperSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject res = new JSObject();
            res.put("opened", true);
            call.resolve(res);
        } catch (Exception e) {
            call.reject("Não foi possível abrir Opções do Desenvolvedor: " + e.getMessage());
        }
    }

    @PluginMethod
    public void isMockLocationEnabled(PluginCall call) {
        JSObject res = new JSObject();
        res.put("enabled", checkMockLocationApp());
        call.resolve(res);
    }

    @PluginMethod
    public void isBatteryOptimizationIgnored(PluginCall call) {
        JSObject res = new JSObject();
        res.put("ignored", checkBatteryOptimizationIgnored());
        call.resolve(res);
    }

    @SuppressLint("BatteryLife")
    @PluginMethod
    public void requestIgnoreBatteryOptimizations(PluginCall call) {
        boolean alreadyIgnored = checkBatteryOptimizationIgnored();
        if (alreadyIgnored) {
            JSObject res = new JSObject();
            res.put("requested", false);
            res.put("ignored", true);
            call.resolve(res);
            return;
        }

        try {
            Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
            intent.setData(Uri.parse("package:" + getContext().getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject res = new JSObject();
            res.put("requested", true);
            res.put("ignored", checkBatteryOptimizationIgnored());
            call.resolve(res);
        } catch (Exception e) {
            try {
                Intent fallback = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(fallback);
                JSObject res = new JSObject();
                res.put("requested", true);
                res.put("ignored", checkBatteryOptimizationIgnored());
                call.resolve(res);
            } catch (Exception ex) {
                call.reject("Erro ao abrir whitelist de bateria: " + ex.getMessage());
            }
        }
    }

    private boolean checkBatteryOptimizationIgnored() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        try {
            PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
            return pm != null && pm.isIgnoringBatteryOptimizations(getContext().getPackageName());
        } catch (Exception e) {
            return false;
        }
    }

    private boolean checkMockLocationApp() {
        try {
            AppOpsManager opsManager = (AppOpsManager) getContext().getSystemService(Context.APP_OPS_SERVICE);
            if (opsManager == null) return false;
            int mode = opsManager.checkOpNoThrow(
                AppOpsManager.OPSTR_MOCK_LOCATION,
                Process.myUid(),
                getContext().getPackageName()
            );
            return mode == AppOpsManager.MODE_ALLOWED;
        } catch (Exception e) {
            return false;
        }
    }

    @PluginMethod
    public void setGnssOptions(PluginCall call) {
        Boolean hold = call.getBoolean("staticHoldEnabled");
        if (hold != null) {
            this.staticHoldEnabled = hold;
        }
        Double factor = call.getDouble("odometerFactor");
        if (factor != null && factor > 0.5 && factor < 1.5) {
            this.odometerFactor = factor;
        }
        JSObject res = new JSObject();
        res.put("updated", true);
        call.resolve(res);
    }

    @SuppressLint("MissingPermission")
    @PluginMethod
    public void connectDevice(PluginCall call) {
        String address = call.getString("address");
        if (address == null || address.isEmpty()) {
            call.reject("Endereço MAC do receptor Bluetooth obrigatório.");
            return;
        }

        Boolean hold = call.getBoolean("staticHoldEnabled");
        if (hold != null) this.staticHoldEnabled = hold;
        Double factor = call.getDouble("odometerFactor");
        if (factor != null && factor > 0.5 && factor < 1.5) this.odometerFactor = factor;

        disconnectInternal(true);

        BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
        if (adapter == null) {
            call.reject("Bluetooth indisponível neste dispositivo.");
            return;
        }

        activeDeviceAddress = address;
        shouldMaintainConnection.set(true);

        new Thread(() -> {
            try {
                acquireRallyWakeLock();
                openSppSocketAndStartLoop(adapter, address);

                BluetoothDevice device = adapter.getRemoteDevice(address);
                String name = device.getName() != null ? device.getName() : address;

                startWatchdog();
                emitConnectionState("connected", "spp_ready");

                JSObject res = new JSObject();
                res.put("connected", true);
                res.put("deviceName", name);
                call.resolve(res);
            } catch (Exception e) {
                shouldMaintainConnection.set(false);
                disconnectInternal(true);
                call.reject("Falha ao conectar Bluetooth SPP: " + e.getMessage());
            }
        }, "PitStop-SPP-Connect").start();
    }

    @PluginMethod
    public void disconnectDevice(PluginCall call) {
        shouldMaintainConnection.set(false);
        activeDeviceAddress = null;
        disconnectInternal(true);
        emitConnectionState("disconnected", "user_requested");
        JSObject res = new JSObject();
        res.put("disconnected", true);
        call.resolve(res);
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

                    JSObject event = new JSObject();
                    event.put("sentence", trimmed);
                    event.put("timestamp", now);
                    notifyListeners("onNmeaData", event);

                    parseAndInjectMock(trimmed);
                }
            } catch (Exception ignored) {
            } finally {
                isRunning.set(false);
            }
        }, "PitStop-NMEA-10Hz");
        readerThread.setPriority(Thread.MAX_PRIORITY);
        readerThread.start();
    }

    private void startWatchdog() {
        stopWatchdog();
        watchdogExecutor = Executors.newSingleThreadScheduledExecutor();
        watchdogExecutor.scheduleWithFixedDelay(() -> {
            if (!shouldMaintainConnection.get() || activeDeviceAddress == null) return;
            if (isReconnecting.get()) return;

            long elapsed = System.currentTimeMillis() - lastPacketTimeMs;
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

    @SuppressLint("MissingPermission")
    private void triggerAutoReconnect() {
        if (!isReconnecting.compareAndSet(false, true)) return;

        new Thread(() -> {
            try {
                emitConnectionState("reconnecting", "watchdog_500ms");
                closeSocketOnly();

                BluetoothAdapter adapter = BluetoothAdapter.getDefaultAdapter();
                if (adapter != null && shouldMaintainConnection.get() && activeDeviceAddress != null) {
                    openSppSocketAndStartLoop(adapter, activeDeviceAddress);
                    emitConnectionState("connected", "watchdog_recovered");
                }
            } catch (Exception ignored) {
                // Watchdog will retry on next cycle while shouldMaintainConnection is true
                lastPacketTimeMs = System.currentTimeMillis();
            } finally {
                isReconnecting.set(false);
            }
        }, "PitStop-Watchdog-Reconnect").start();
    }

    private void emitConnectionState(String state, String reason) {
        JSObject payload = new JSObject();
        payload.put("state", state);
        payload.put("reason", reason);
        notifyListeners("onConnectionStateChange", payload);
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
        LocationManager lm = (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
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
        LocationManager lm = (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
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

        if ("RMC".equals(type) && parts.length >= 9 && "A".equals(parts[2])) {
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
        } else if ("GGA".equals(type) && parts.length >= 10) {
            double lat = parseCoord(parts[2], parts[3]);
            double lon = parseCoord(parts[4], parts[5]);
            if (!Double.isNaN(lat) && !Double.isNaN(lon)) {
                lastLat = lat;
                lastLon = lon;
            }
            if (!parts[6].isEmpty()) {
                try {
                    lastFixQuality = Integer.parseInt(parts[6]);
                } catch (NumberFormatException ignored) {}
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
        LocationManager lm = (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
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

    /**
     * Converts NMEA DDMM.MMMMMM / DDDMM.MMMMMM into pure 64-bit IEEE-754 double decimal degrees.
     */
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
            PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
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
    protected void handleOnDestroy() {
        shouldMaintainConnection.set(false);
        disconnectInternal(true);
        super.handleOnDestroy();
    }
}
