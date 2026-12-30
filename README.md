# TelloAero — APK Nativa Android + Estación IA para DJI Ryze Tello

Aplicación móvil para revivir drones **DJI Ryze Tello / Tello EDU / RoboMaster TT** descontinuados **sin la app oficial, sin PC y sin Termux**.

Sincroniza este repositorio con tu cuenta de GitHub y **GitHub Actions** compilará automáticamente la **APK nativa de Android** (Capacitor 9 + plugin Java UDP directo + decodificador H.264 por hardware `MediaCodec` + guardado en Galería vía `MediaStore`).

## Descargar tu APK Nativa desde GitHub (Sin PC)

1. Sincroniza / sube este proyecto a tu cuenta de GitHub.
2. En GitHub, ve a la pestaña **Actions → Build TelloAero Android APK**.
3. Al finalizar la compilación (o al pulsar **Run workflow**), descarga el artefacto **`TelloAero-APK`** e instala `app-debug.apk` en tu teléfono Android.
4. **Sin servidor obligatorio:** la APK funciona al 100% de forma local para volar el dron, ver la cámara en vivo, seguir rostros, grabar tomas automáticas y guardar todo en tu Galería.
5. **IA Gemini opcional (cada usuario su servidor):** no se comparte ninguna clave global. Quien quiera usar **Gemini Vision**, el planificador de misiones o el asesor técnico puede desplegar su propio servidor Node (`server.ts`) con su `GEMINI_API_KEY` y pegar la URL en **Vincular Tello → APK Nativa**.

## Características incluidas

- **Conexión UDP Directa (Sin Termux):** `TelloUdpPlugin.java` abre los puertos `8889` (comandos), `8890` (telemetría) y `11111` (video H.264) directamente en Android.
- **Split Wi-Fi / 4G simultáneo:** Enlaza **solo los sockets UDP** al Wi-Fi `TELLO-XXXXXX` (`network.bindSocket`) para que tu teléfono pueda mantener datos móviles 4G/5G activos para **Gemini Vision**.
- **Decodificador H.264 por Hardware (`MediaCodec`):** Sin `ffmpeg`, menor latencia y menor consumo de batería en exteriores.
- **Guardado Directo en Galería Android:** Videos limpios (sin HUD) y panorámicas 360° se guardan en `Movies/TelloAero` y `Pictures/TelloAero` mediante `MediaStore`.
- **Tomas Automáticas y Modo Exterior:** Seguimiento facial PID, Órbita 360°, Dronie Auto, Grúa Vertical, Espiral Exterior, Bumerán Auto, Panorámica 360° Auto y Modo Exterior / Viento (`85 cm/s`, alerta VPS `850 cm`, retorno `22%` batería).

## Desarrollo Local / Servidor IA

```bash
npm install
cp .env.example .env
# Configura GEMINI_API_KEY en .env
npm run dev
```

Compilar la versión web:
```bash
npm run build
npm start
```

Preparar o compilar Android localmente (opcional si usas Android Studio / JDK 21):
```bash
npm run android:prepare
npm run android:apk
```
