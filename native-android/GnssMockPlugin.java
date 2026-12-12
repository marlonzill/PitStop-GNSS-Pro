package com.pitstop.gnss;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.AppOpsManager;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.os.Process;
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

import java.util.Set;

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
public class GnssMockPlugin extends Plugin implements GnssForegroundService.TelemetryBridgeListener {
    private PluginCall pendingConnectCall;

    @Override
    public void load() {
        super.load();
        GnssForegroundService.setBridgeListener(this);
        GnssForegroundService.setAppInBackground(false);
    }

    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        // Pure background mode: suspend 100% of WebView notifyListeners immediately
        GnssForegroundService.setAppInBackground(true);
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        GnssForegroundService.setAppInBackground(false);
    }

    @PluginMethod
    public void setUiVisibility(PluginCall call) {
        Boolean visible = call.getBoolean("visible", true);
        GnssForegroundService.setAppInBackground(visible != null && !visible);
        JSObject res = new JSObject();
        res.put("ok", true);
        call.resolve(res);
    }

    private JSObject snapshotToJs(GnssForegroundService.TelemetrySnapshot snap) {
        JSObject res = new JSObject();
        res.put("connectionState", snap.connectionState);
        res.put("deviceName", snap.deviceName);
        if (!Double.isNaN(snap.latitude)) {
            res.put("latitude", snap.latitude);
        } else {
            res.put("latitude", JSObject.NULL);
        }
        if (!Double.isNaN(snap.longitude)) {
            res.put("longitude", snap.longitude);
        } else {
            res.put("longitude", JSObject.NULL);
        }
        res.put("gnssTime", snap.gnssTime);
        res.put("gnssUtc", snap.gnssUtc);
        res.put("injectedTime", snap.injectedTime);
        res.put("mockLatencyMs", snap.mockLatencyMs);
        res.put("hasFix", snap.hasFix);
        res.put("fixQuality", snap.fixQuality);
        res.put("fixQualityLabel", snap.fixQualityLabel);
        res.put("updateRateHz", snap.updateRateHz);
        res.put("speedKmh", snap.speedKmh);
        res.put("speedMps", snap.speedMps);
        res.put("bearingDeg", snap.bearingDeg);
        res.put("ellipsoidalAltitudeM", snap.ellipsoidalAltitudeM);
        res.put("orthometricAltitudeM", snap.orthometricAltitudeM);
        res.put("geoidSeparationM", snap.geoidSeparationM);
        res.put("hdop", snap.hdop);
        res.put("accuracyM", snap.accuracyM);
        res.put("totalSatsInUse", snap.totalSatsInUse);
        res.put("gpsSatsInUse", snap.gpsSatsInUse);
        res.put("glonassSatsInUse", snap.glonassSatsInUse);
        res.put("ggaPackets", snap.ggaPackets);
        res.put("rmcPackets", snap.rmcPackets);
        res.put("droppedPackets", snap.droppedPackets);
        res.put("corruptedPackets", snap.corruptedPackets);
        return res;
    }

    @PluginMethod
    public void getTelemetrySnapshot(PluginCall call) {
        GnssForegroundService.TelemetrySnapshot snap = GnssForegroundService.getTelemetrySnapshot();
        call.resolve(snapshotToJs(snap));
    }

    @PluginMethod
    public void getBlackboxDiagnostics(PluginCall call) {
        GnssForegroundService.BlackboxSnapshot snap = GnssForegroundService.getBlackboxSnapshot();
        JSObject res = new JSObject();
        res.put("deviceModel", snap.deviceModel);
        res.put("androidVersion", snap.androidVersion);
        res.put("garminRxHz", snap.garminRxHz);
        res.put("androidInjectHz", snap.androidInjectHz);
        res.put("maxPacketGapMs", snap.maxPacketGapMs);
        res.put("droppedPackets", snap.droppedPackets);
        res.put("corruptedPackets", snap.corruptedPackets);
        res.put("ggaPackets", snap.ggaPackets);
        res.put("rmcPackets", snap.rmcPackets);
        res.put("filteredSpikes", snap.filteredSpikes);
        res.put("watchdogTimeoutMs", snap.watchdogTimeoutMs);
        res.put("isBackgroundMode", snap.isBackgroundMode);

        JSArray eventsArray = new JSArray();
        for (GnssForegroundService.BlackboxEvent ev : snap.events) {
            JSObject obj = new JSObject();
            obj.put("timestamp", ev.timestamp);
            obj.put("type", ev.type);
            obj.put("message", ev.message);
            eventsArray.put(obj);
        }
        res.put("events", eventsArray);
        call.resolve(res);
    }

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
    public void getDeviceCompatibilityInfo(PluginCall call) {
        JSObject res = new JSObject();
        res.put("manufacturer", Build.MANUFACTURER != null ? Build.MANUFACTURER : "Android");
        res.put("model", Build.MODEL != null ? Build.MODEL : "Dispositivo");
        res.put("androidRelease", Build.VERSION.RELEASE != null ? Build.VERSION.RELEASE : String.valueOf(Build.VERSION.SDK_INT));
        res.put("sdkInt", Build.VERSION.SDK_INT);
        res.put("systemLocationEnabled", checkSystemLocationEnabled());
        res.put("batteryOptimizationIgnored", checkBatteryOptimizationIgnored());
        res.put("mockLocationEnabled", checkMockLocationApp());

        boolean locOk = ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_FINE_LOCATION)
            == PackageManager.PERMISSION_GRANTED;
        boolean btOk = Build.VERSION.SDK_INT < Build.VERSION_CODES.S
            || ContextCompat.checkSelfPermission(getContext(), Manifest.permission.BLUETOOTH_CONNECT)
                == PackageManager.PERMISSION_GRANTED;
        res.put("locationPermission", locOk);
        res.put("bluetoothPermission", btOk);
        call.resolve(res);
    }

    @PluginMethod
    public void openLocationSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject res = new JSObject();
            res.put("opened", true);
            res.put("systemLocationEnabled", checkSystemLocationEnabled());
            call.resolve(res);
        } catch (Exception e) {
            call.reject("Não foi possível abrir ajustes de Localização: " + e.getMessage());
        }
    }

    @PluginMethod
    public void openSystemBluetoothBatterySettings(PluginCall call) {
        String[] candidatePackages = new String[] {
            "com.android.bluetooth",
            "com.google.android.bluetooth",
            "com.samsung.android.bluetooth"
        };
        PackageManager pm = getContext().getPackageManager();
        for (String pkg : candidatePackages) {
            try {
                pm.getPackageInfo(pkg, 0);
                Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                intent.setData(Uri.parse("package:" + pkg));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                if (intent.resolveActivity(pm) != null) {
                    getContext().startActivity(intent);
                    JSObject res = new JSObject();
                    res.put("opened", true);
                    res.put("packageName", pkg);
                    call.resolve(res);
                    return;
                }
            } catch (Exception ignored) {}
        }

        try {
            Intent btIntent = new Intent(Settings.ACTION_BLUETOOTH_SETTINGS);
            btIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(btIntent);
            JSObject res = new JSObject();
            res.put("opened", true);
            res.put("packageName", "settings.bluetooth");
            call.resolve(res);
        } catch (Exception e) {
            call.reject("Não foi possível abrir os ajustes de bateria do Bluetooth: " + e.getMessage());
        }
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

    private boolean checkSystemLocationEnabled() {
        try {
            LocationManager lm = (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
            if (lm == null) return false;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                return lm.isLocationEnabled();
            }
            return lm.isProviderEnabled(LocationManager.GPS_PROVIDER)
                || lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER);
        } catch (Exception e) {
            return true;
        }
    }

    @PluginMethod
    public void setGnssOptions(PluginCall call) {
        Double factor = call.getDouble("odometerFactor", 1.0);
        GnssForegroundService.updateLiveOptions(factor != null ? factor : 1.0);

        JSObject res = new JSObject();
        res.put("updated", true);
        call.resolve(res);
    }

    @PluginMethod
    public void connectDevice(PluginCall call) {
        String address = call.getString("address");
        if (address == null || address.isEmpty()) {
            call.reject("Endereço MAC do receptor Bluetooth obrigatório.");
            return;
        }

        // Android 9 & 10 require system Location master toggle ON before opening Bluetooth SPP sockets
        if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.Q && !checkSystemLocationEnabled()) {
            try {
                Intent locIntent = new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS);
                locIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(locIntent);
            } catch (Exception ignored) {}
            call.reject("Localização do sistema desligada (obrigatória no Android 9/10 para Bluetooth SPP). Ative o GPS do celular e tente novamente.");
            return;
        }

        Double factor = call.getDouble("odometerFactor", 1.0);

        GnssForegroundService.setBridgeListener(this);
        this.pendingConnectCall = call;

        Intent serviceIntent = new Intent(getContext(), GnssForegroundService.class);
        serviceIntent.setAction(GnssForegroundService.ACTION_START);
        serviceIntent.putExtra(GnssForegroundService.EXTRA_ADDRESS, address);
        serviceIntent.putExtra(GnssForegroundService.EXTRA_ODOMETER_FACTOR, factor != null ? factor : 1.0);

        ContextCompat.startForegroundService(getContext(), serviceIntent);
    }

    @PluginMethod
    public void disconnectDevice(PluginCall call) {
        Intent serviceIntent = new Intent(getContext(), GnssForegroundService.class);
        serviceIntent.setAction(GnssForegroundService.ACTION_STOP);
        getContext().startService(serviceIntent);

        JSObject res = new JSObject();
        res.put("disconnected", true);
        call.resolve(res);
    }

    @Override
    public void onTelemetrySnapshot(GnssForegroundService.TelemetrySnapshot snapshot) {
        notifyListeners("onTelemetrySnapshot", snapshotToJs(snapshot));
    }

    @Override
    public void onConnectionState(String state, String reason) {
        JSObject payload = new JSObject();
        payload.put("state", state);
        payload.put("reason", reason);
        notifyListeners("onConnectionStateChange", payload);
    }

    @Override
    public void onConnectResult(boolean connected, String deviceName, String errorMessage) {
        PluginCall call = this.pendingConnectCall;
        this.pendingConnectCall = null;
        if (call == null) return;

        if (connected) {
            JSObject res = new JSObject();
            res.put("connected", true);
            res.put("deviceName", deviceName);
            call.resolve(res);
        } else {
            call.reject(errorMessage != null ? errorMessage : "Falha na conexão Bluetooth SPP.");
        }
    }

    @Override
    protected void handleOnDestroy() {
        GnssForegroundService.setBridgeListener(null);
        super.handleOnDestroy();
    }
}
