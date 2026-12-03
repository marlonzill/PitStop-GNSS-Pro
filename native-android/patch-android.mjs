import fs from 'fs';
import path from 'path';

const androidDir = path.resolve('android');
const javaPkgDir = path.join(androidDir, 'app/src/main/java/com/pitstop/gnss');
const manifestPath = path.join(androidDir, 'app/src/main/AndroidManifest.xml');

if (!fs.existsSync(javaPkgDir)) {
  fs.mkdirSync(javaPkgDir, { recursive: true });
}

// 1. Copy native GnssMockPlugin.java and MainActivity.java
fs.copyFileSync(
  path.resolve('native-android/GnssMockPlugin.java'),
  path.join(javaPkgDir, 'GnssMockPlugin.java')
);
fs.copyFileSync(
  path.resolve('native-android/MainActivity.java'),
  path.join(javaPkgDir, 'MainActivity.java')
);

// 2. Patch AndroidManifest.xml with Bluetooth + GNSS + Mock Location permissions
if (fs.existsSync(manifestPath)) {
  let manifest = fs.readFileSync(manifestPath, 'utf8');
  const requiredPermissions = [
    '<uses-permission android:name="android.permission.BLUETOOTH" android:maxSdkVersion="30" />',
    '<uses-permission android:name="android.permission.BLUETOOTH_ADMIN" android:maxSdkVersion="30" />',
    '<uses-permission android:name="android.permission.BLUETOOTH_CONNECT" />',
    '<uses-permission android:name="android.permission.BLUETOOTH_SCAN" android:usesPermissionFlags="neverForLocation" />',
    '<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />',
    '<uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />',
    '<uses-permission android:name="android.permission.ACCESS_MOCK_LOCATION" />',
    '<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />',
    '<uses-permission android:name="android.permission.WAKE_LOCK" />',
    '<uses-permission android:name="android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS" />',
  ];

  const missing = requiredPermissions.filter((perm) => {
    const match = perm.match(/android:name="([^"]+)"/);
    return match ? !manifest.includes(match[1]) : false;
  });

  if (missing.length > 0) {
    manifest = manifest.replace(
      '<application',
      `    ${missing.join('\n    ')}\n\n    <application`
    );
    fs.writeFileSync(manifestPath, manifest, 'utf8');
  }
}

console.log('Android native GnssMockPlugin and permissions patched successfully.');
