const { withAndroidManifest, AndroidConfig } = require('expo/config-plugins');

// The library's service class, fully qualified.  Using just
// ".RNBackgroundActionsTask" here would create a second, bogus service in our
// own package instead of merging attributes into the library's service.
const SERVICE_NAME = 'com.asterinet.react.bgactions.RNBackgroundActionsTask';

const PERMISSIONS = [
  'android.permission.CAMERA',
  'android.permission.ACCESS_FINE_LOCATION',
  'android.permission.ACCESS_COARSE_LOCATION',
  'android.permission.ACCESS_BACKGROUND_LOCATION',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_LOCATION',
  'android.permission.FOREGROUND_SERVICE_DATA_SYNC',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.WAKE_LOCK',
  'android.permission.VIBRATE',
];

function dedupePermissions(manifest) {
  const used = manifest.manifest['uses-permission'];
  if (!Array.isArray(used)) {
    return;
  }
  const seen = new Set();
  manifest.manifest['uses-permission'] = used.filter((entry) => {
    const name = entry && entry.$ && entry.$['android:name'];
    if (!name) {
      return true;
    }
    if (seen.has(name)) {
      return false;
    }
    seen.add(name);
    return true;
  });
}

/**
 * react-native-background-actions declares its foreground service without a
 * foregroundServiceType.  Android 14+ requires one for every FGS, so merge the
 * two types the assistance session uses into the library's service and make
 * the needed permissions explicit in the final manifest.
 */
module.exports = function withBackgroundService(config) {
  return withAndroidManifest(config, (configWithManifest) => {
    const manifest = configWithManifest.modResults;

    for (const permission of PERMISSIONS) {
      AndroidConfig.Permissions.addPermission(manifest, permission);
    }

    const application =
      AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);
    const services = application.service ?? [];
    let service = services.find(
      (entry) => entry.$ && entry.$['android:name'] === SERVICE_NAME,
    );
    if (!service) {
      service = { $: { 'android:name': SERVICE_NAME } };
      services.push(service);
    }
    service.$['android:foregroundServiceType'] = 'location|dataSync';
    service.$['android:exported'] = 'false';

    application.service = services;
    dedupePermissions(manifest);
    configWithManifest.modResults = manifest;
    return configWithManifest;
  });
};
