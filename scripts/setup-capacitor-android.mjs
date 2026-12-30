import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const androidDir = path.join(rootDir, 'android');
const javaPkgDir = path.join(
  androidDir,
  'app',
  'src',
  'main',
  'java',
  'com',
  'telloaero',
  'app'
);
const manifestPath = path.join(androidDir, 'app', 'src', 'main', 'AndroidManifest.xml');
const stringsPath = path.join(androidDir, 'app', 'src', 'main', 'res', 'values', 'strings.xml');

if (!fs.existsSync(androidDir)) {
  console.error('No se encontró la carpeta android/. Ejecuta primero: npx cap add android');
  process.exit(1);
}

// 1. Copiar código nativo Java (plugin UDP + MediaCodec + MediaStore y MainActivity)
fs.mkdirSync(javaPkgDir, { recursive: true });
for (const file of ['TelloUdpPlugin.java', 'MainActivity.java']) {
  const src = path.join(rootDir, 'android-native', file);
  const dst = path.join(javaPkgDir, file);
  fs.copyFileSync(src, dst);
  console.log(`[Android] Copiado ${file} -> ${path.relative(rootDir, dst)}`);
}

// 2. Actualizar AndroidManifest.xml con permisos UDP, Wi-Fi y Galería + cleartext
if (fs.existsSync(manifestPath)) {
  let manifest = fs.readFileSync(manifestPath, 'utf8');

  if (!manifest.includes('android:usesCleartextTraffic')) {
    manifest = manifest.replace(
      '<application',
      '<application\n        android:usesCleartextTraffic="true"'
    );
  }

  const requiredPermissions = [
    '<uses-permission android:name="android.permission.INTERNET" />',
    '<uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />',
    '<uses-permission android:name="android.permission.CHANGE_NETWORK_STATE" />',
    '<uses-permission android:name="android.permission.ACCESS_WIFI_STATE" />',
    '<uses-permission android:name="android.permission.CHANGE_WIFI_STATE" />',
    '<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />',
    '<uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />',
    '<uses-permission android:name="android.permission.NEARBY_WIFI_DEVICES" />',
    '<uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="28" />',
    '<uses-permission android:name="android.permission.WAKE_LOCK" />',
  ];

  const missing = requiredPermissions.filter((perm) => !manifest.includes(perm));
  if (missing.length > 0) {
    manifest = manifest.replace(
      '</manifest>',
      `    ${missing.join('\n    ')}\n</manifest>`
    );
  }

  fs.writeFileSync(manifestPath, manifest, 'utf8');
  console.log('[Android] AndroidManifest.xml actualizado con permisos UDP/Wi-Fi/Galería.');
}

// 3. Asegurar nombre visible de la app en strings.xml
if (fs.existsSync(stringsPath)) {
  let strings = fs.readFileSync(stringsPath, 'utf8');
  strings = strings.replace(
    /<string name="app_name">.*?<\/string>/,
    '<string name="app_name">TelloAero</string>'
  );
  strings = strings.replace(
    /<string name="title_activity_main">.*?<\/string>/,
    '<string name="title_activity_main">TelloAero</string>'
  );
  fs.writeFileSync(stringsPath, strings, 'utf8');
  console.log('[Android] strings.xml configurado con nombre TelloAero.');
}

console.log('[Android] Proyecto nativo listo para compilar con Gradle.');
