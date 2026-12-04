import fs from 'fs';
import path from 'path';

const androidDir = path.resolve('android');
const javaPkgDir = path.join(androidDir, 'app/src/main/java/com/pitstop/gnss');
const manifestPath = path.join(androidDir, 'app/src/main/AndroidManifest.xml');
const stylesPath = path.join(androidDir, 'app/src/main/res/values/styles.xml');

if (!fs.existsSync(javaPkgDir)) {
  fs.mkdirSync(javaPkgDir, { recursive: true });
}

// 1. Copy native GnssForegroundService.java, GnssMockPlugin.java, and MainActivity.java
fs.copyFileSync(
  path.resolve('native-android/GnssForegroundService.java'),
  path.join(javaPkgDir, 'GnssForegroundService.java')
);
fs.copyFileSync(
  path.resolve('native-android/GnssMockPlugin.java'),
  path.join(javaPkgDir, 'GnssMockPlugin.java')
);
fs.copyFileSync(
  path.resolve('native-android/MainActivity.java'),
  path.join(javaPkgDir, 'MainActivity.java')
);

// 2. Patch AndroidManifest.xml with permissions and GnssForegroundService (foregroundServiceType="location")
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
    '<uses-permission android:name="android.permission.FOREGROUND_SERVICE_LOCATION" />',
    '<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />',
    '<uses-permission android:name="android.permission.WAKE_LOCK" />',
    '<uses-permission android:name="android.permission.ACCESS_WIFI_STATE" />',
    '<uses-permission android:name="android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS" />',
  ];

  const missingPerms = requiredPermissions.filter((perm) => {
    const match = perm.match(/android:name="([^"]+)"/);
    return match ? !manifest.includes(match[1]) : false;
  });

  if (missingPerms.length > 0) {
    manifest = manifest.replace(
      '<application',
      `    ${missingPerms.join('\n    ')}\n\n    <application`
    );
  }

  if (!manifest.includes('GnssForegroundService')) {
    const serviceXml = `
        <service
            android:name=".GnssForegroundService"
            android:enabled="true"
            android:exported="false"
            android:foregroundServiceType="location" />`;
    manifest = manifest.replace('</application>', `${serviceXml}\n    </application>`);
  }

  fs.writeFileSync(manifestPath, manifest, 'utf8');
}

// 3. Patch styles.xml for dark StatusBar & NavigationBar without overlapping WebView
if (fs.existsSync(stylesPath)) {
  let styles = fs.readFileSync(stylesPath, 'utf8');
  const statusItems = [
    '<item name="android:statusBarColor">#0B0F17</item>',
    '<item name="android:navigationBarColor">#0B0F17</item>',
    '<item name="android:windowLightStatusBar">false</item>',
    '<item name="android:fitsSystemWindows">true</item>',
  ];

  const missingStyleItems = statusItems.filter((item) => {
    const match = item.match(/name="([^"]+)"/);
    return match ? !styles.includes(match[1]) : false;
  });

  if (missingStyleItems.length > 0 && styles.includes('</style>')) {
    styles = styles.replace(
      '</style>',
      `    ${missingStyleItems.join('\n        ')}\n    </style>`
    );
    fs.writeFileSync(stylesPath, styles, 'utf8');
  }
}

// 4. Sync Android APK versionName & versionCode from package.json
const appBuildGradlePath = path.join(androidDir, 'app/build.gradle');
const pkgPath = path.resolve('package.json');
if (fs.existsSync(appBuildGradlePath) && fs.existsSync(pkgPath)) {
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const verStr = String(pkg.version || '2.1.0');
  const [maj = '2', min = '1', pat = '0'] = verStr.split('.');
  const versionCode = Number(maj) * 10000 + Number(min) * 100 + Number(pat);

  let gradle = fs.readFileSync(appBuildGradlePath, 'utf8');
  gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${versionCode}`);
  gradle = gradle.replace(/versionName\s+"[^"]+"/, `versionName "${verStr}"`);
  fs.writeFileSync(appBuildGradlePath, gradle, 'utf8');
}

console.log('Android GnssForegroundService, GnssMockPlugin, MainActivity StatusBar/Insets, version, and manifest patched successfully.');
