package com.telloaero.app;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.graphics.ImageFormat;
import android.graphics.Rect;
import android.graphics.YuvImage;
import android.media.Image;
import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaFormat;
import android.media.MediaScannerConnection;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(name = "TelloUdp")
public class TelloUdpPlugin extends Plugin {
    private static final String TAG = "TelloUdpPlugin";
    private static final int CMD_PORT = 8889;
    private static final int STATE_PORT = 8890;
    private static final int VIDEO_PORT = 11111;
    private static final int FRAME_THROTTLE_MS = 45;

    private volatile String telloIp = "192.168.10.1";
    private volatile boolean connected = false;
    private volatile boolean udpCommandReady = false;
    private volatile long lastStateAt = 0L;
    private volatile long lastVideoAt = 0L;
    private volatile long lastFrameEmitAt = 0L;
    private volatile String lastCommandResponse = null;
    private volatile boolean hardwareDecoderAvailable = false;
    private volatile boolean wifiNetworkBound = false;

    private DatagramSocket cmdSocket;
    private DatagramSocket stateSocket;
    private DatagramSocket videoSocket;
    private Network wifiNetwork;
    private ConnectivityManager.NetworkCallback wifiCallback;

    private final AtomicBoolean running = new AtomicBoolean(false);
    private final AtomicBoolean decoderRunning = new AtomicBoolean(false);
    private final ConcurrentLinkedQueue<PluginCall> pendingCmdCalls = new ConcurrentLinkedQueue<>();
    private final ExecutorService sendExecutor = Executors.newSingleThreadExecutor();

    private Thread cmdRxThread;
    private Thread stateRxThread;
    private Thread videoRxThread;
    private Thread statusThread;
    private Thread decoderOutputThread;

    private MediaCodec h264Decoder;
    private final Object decoderLock = new Object();

    @PluginMethod
    public void connect(PluginCall call) {
        String ip = call.getString("telloIp", "192.168.10.1");
        if (ip != null && !ip.trim().isEmpty()) {
            telloIp = ip.trim();
        }
        stopAll();
        bindWifiNetworkIfAvailable();

        try {
            cmdSocket = new DatagramSocket();
            cmdSocket.setSoTimeout(1000);
            tryBindSocketToWifi(cmdSocket);
            udpCommandReady = true;

            stateSocket = new DatagramSocket(null);
            stateSocket.setReuseAddress(true);
            stateSocket.setSoTimeout(1000);
            stateSocket.bind(new InetSocketAddress("0.0.0.0", STATE_PORT));
            tryBindSocketToWifi(stateSocket);

            videoSocket = new DatagramSocket(null);
            videoSocket.setReuseAddress(true);
            videoSocket.setSoTimeout(1000);
            videoSocket.setReceiveBufferSize(512 * 1024);
            videoSocket.bind(new InetSocketAddress("0.0.0.0", VIDEO_PORT));
            tryBindSocketToWifi(videoSocket);

            running.set(true);
            connected = true;

            startCmdReceiver();
            startStateReceiver();
            startVideoReceiver();
            startStatusHeartbeat();

            JSObject result = buildStatusObject();
            result.put("ok", true);
            notifyListeners("bridgeStatus", buildStatusObject());
            call.resolve(result);
        } catch (Exception e) {
            Log.e(TAG, "Error iniciando sockets UDP Tello", e);
            stopAll();
            call.reject("No se pudieron abrir los sockets UDP del Tello: " + e.getMessage());
        }
    }

    @PluginMethod
    public void disconnect(PluginCall call) {
        stopAll();
        notifyListeners("bridgeStatus", buildStatusObject());
        JSObject result = buildStatusObject();
        result.put("ok", true);
        call.resolve(result);
    }

    @PluginMethod
    public void setTelloIp(PluginCall call) {
        String ip = call.getString("ip");
        if (ip != null && !ip.trim().isEmpty()) {
            telloIp = ip.trim();
        }
        notifyListeners("bridgeStatus", buildStatusObject());
        call.resolve(buildStatusObject());
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        call.resolve(buildStatusObject());
    }

    @PluginMethod
    public void sendCommand(PluginCall call) {
        String command = call.getString("command");
        boolean fireAndForget = Boolean.TRUE.equals(call.getBoolean("fireAndForget", false));
        if (command == null || command.trim().isEmpty()) {
            call.reject("Comando vacío");
            return;
        }
        final String clean = command.trim();
        if (!running.get() || cmdSocket == null || cmdSocket.isClosed()) {
            JSObject err = new JSObject();
            err.put("ok", false);
            err.put("response", "UDP nativo no conectado");
            call.resolve(err);
            return;
        }

        if ("streamon".equalsIgnoreCase(clean)) {
            startHardwareDecoder();
        } else if ("streamoff".equalsIgnoreCase(clean)) {
            stopHardwareDecoder();
        }

        final boolean skipReply = fireAndForget || clean.startsWith("rc ");
        if (!skipReply) {
            pendingCmdCalls.add(call);
            sendExecutor.execute(() -> {
                try {
                    byte[] payload = clean.getBytes(StandardCharsets.UTF_8);
                    InetAddress addr = InetAddress.getByName(telloIp);
                    DatagramPacket pkt = new DatagramPacket(payload, payload.length, addr, CMD_PORT);
                    cmdSocket.send(pkt);
                } catch (Exception e) {
                    if (pendingCmdCalls.remove(call)) {
                        JSObject out = new JSObject();
                        out.put("ok", false);
                        out.put("response", "Error UDP: " + e.getMessage());
                        call.resolve(out);
                    }
                }
            });

            // Timeout de seguridad para evitar promesas colgadas
            new Thread(() -> {
                try {
                    Thread.sleep(3000);
                } catch (InterruptedException ignored) {
                }
                if (pendingCmdCalls.remove(call)) {
                    JSObject out = new JSObject();
                    out.put("ok", false);
                    out.put("response", "Sin respuesta de " + telloIp + ":" + CMD_PORT);
                    call.resolve(out);
                }
            }, "tello-cmd-timeout").start();
        } else {
            sendExecutor.execute(() -> {
                try {
                    byte[] payload = clean.getBytes(StandardCharsets.UTF_8);
                    InetAddress addr = InetAddress.getByName(telloIp);
                    DatagramPacket pkt = new DatagramPacket(payload, payload.length, addr, CMD_PORT);
                    cmdSocket.send(pkt);
                } catch (Exception e) {
                    Log.w(TAG, "Error enviando RC UDP: " + e.getMessage());
                }
            });
            JSObject out = new JSObject();
            out.put("ok", true);
            out.put("response", "sent");
            call.resolve(out);
        }
    }

    @PluginMethod
    public void saveMediaToGallery(PluginCall call) {
        String base64 = call.getString("base64");
        String filename = call.getString("filename", "tello_" + System.currentTimeMillis() + ".mp4");
        String mimeType = call.getString("mimeType", "video/mp4");
        String kind = call.getString("kind", "video");

        if (base64 == null || base64.isEmpty()) {
            call.reject("Datos de archivo vacíos");
            return;
        }

        String cleanBase64 = base64;
        int commaIdx = base64.indexOf(',');
        if (commaIdx >= 0) {
            cleanBase64 = base64.substring(commaIdx + 1);
        }

        try {
            byte[] bytes = Base64.decode(cleanBase64, Base64.DEFAULT);
            boolean isVideo = "video".equals(kind) || (mimeType != null && mimeType.startsWith("video/"));
            String savedLocation;

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentResolver resolver = getContext().getContentResolver();
                ContentValues values = new ContentValues();
                values.put(MediaStore.MediaColumns.DISPLAY_NAME, filename);
                values.put(MediaStore.MediaColumns.MIME_TYPE, mimeType);
                values.put(
                        MediaStore.MediaColumns.RELATIVE_PATH,
                        isVideo
                                ? Environment.DIRECTORY_MOVIES + "/TelloAero"
                                : Environment.DIRECTORY_PICTURES + "/TelloAero"
                );
                values.put(MediaStore.MediaColumns.IS_PENDING, 1);

                Uri collection = isVideo
                        ? MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                        : MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);

                Uri itemUri = resolver.insert(collection, values);
                if (itemUri == null) {
                    throw new IOException("No se pudo crear el archivo en MediaStore");
                }
                try (OutputStream out = resolver.openOutputStream(itemUri)) {
                    if (out == null) throw new IOException("Stream de salida nulo");
                    out.write(bytes);
                }
                values.clear();
                values.put(MediaStore.MediaColumns.IS_PENDING, 0);
                resolver.update(itemUri, values, null, null);
                savedLocation = itemUri.toString();
            } else {
                File dir = new File(
                        Environment.getExternalStoragePublicDirectory(
                                isVideo ? Environment.DIRECTORY_MOVIES : Environment.DIRECTORY_PICTURES
                        ),
                        "TelloAero"
                );
                if (!dir.exists() && !dir.mkdirs()) {
                    throw new IOException("No se pudo crear carpeta TelloAero");
                }
                File outFile = new File(dir, filename);
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    fos.write(bytes);
                }
                MediaScannerConnection.scanFile(
                        getContext(),
                        new String[]{outFile.getAbsolutePath()},
                        new String[]{mimeType},
                        null
                );
                savedLocation = outFile.getAbsolutePath();
            }

            JSObject res = new JSObject();
            res.put("ok", true);
            res.put("uri", savedLocation);
            res.put("filename", filename);
            call.resolve(res);
        } catch (Exception e) {
            Log.e(TAG, "Error guardando archivo en Galería", e);
            call.reject("Error guardando en Galería: " + e.getMessage());
        }
    }

    private void bindWifiNetworkIfAvailable() {
        try {
            ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return;

            // Primero buscar si ya hay una red Wi-Fi activa sin salir del hilo
            for (Network net : cm.getAllNetworks()) {
                NetworkCapabilities caps = cm.getNetworkCapabilities(net);
                if (caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) {
                    wifiNetwork = net;
                    wifiNetworkBound = true;
                    break;
                }
            }

            // Registrar callback para detectar reconexiones Wi-Fi del dron (sin exigir internet)
            if (wifiCallback != null) {
                try {
                    cm.unregisterNetworkCallback(wifiCallback);
                } catch (Exception ignored) {
                }
            }
            NetworkRequest req = new NetworkRequest.Builder()
                    .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
                    .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    .build();

            wifiCallback = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(Network network) {
                    wifiNetwork = network;
                    wifiNetworkBound = true;
                    tryBindSocketToWifi(cmdSocket);
                    tryBindSocketToWifi(stateSocket);
                    tryBindSocketToWifi(videoSocket);
                    notifyListeners("bridgeStatus", buildStatusObject());
                }

                @Override
                public void onLost(Network network) {
                    if (network.equals(wifiNetwork)) {
                        wifiNetwork = null;
                        wifiNetworkBound = false;
                        notifyListeners("bridgeStatus", buildStatusObject());
                    }
                }
            };
            cm.registerNetworkCallback(req, wifiCallback);
        } catch (Exception e) {
            Log.w(TAG, "No se pudo enlazar callback Wi-Fi específico: " + e.getMessage());
            wifiNetworkBound = false;
        }
    }

    private void tryBindSocketToWifi(DatagramSocket socket) {
        if (socket == null || wifiNetwork == null) return;
        try {
            wifiNetwork.bindSocket(socket);
        } catch (Exception e) {
            Log.w(TAG, "No se pudo enlazar socket a red Wi-Fi: " + e.getMessage());
        }
    }

    private void startCmdReceiver() {
        cmdRxThread = new Thread(() -> {
            byte[] buf = new byte[2048];
            while (running.get() && cmdSocket != null && !cmdSocket.isClosed()) {
                try {
                    DatagramPacket pkt = new DatagramPacket(buf, buf.length);
                    cmdSocket.receive(pkt);
                    String resp = new String(pkt.getData(), 0, pkt.getLength(), StandardCharsets.UTF_8).trim();
                    lastCommandResponse = resp;

                    JSObject evt = new JSObject();
                    evt.put("payload", resp);
                    notifyListeners("cmdResponse", evt);

                    PluginCall pending = pendingCmdCalls.poll();
                    if (pending != null) {
                        JSObject out = new JSObject();
                        out.put("ok", !"error".equalsIgnoreCase(resp));
                        out.put("response", resp);
                        pending.resolve(out);
                    }
                } catch (IOException ignored) {
                    // Timeout normal de lectura para revisar running flag
                }
            }
        }, "tello-cmd-rx");
        cmdRxThread.start();
    }

    private void startStateReceiver() {
        stateRxThread = new Thread(() -> {
            byte[] buf = new byte[2048];
            while (running.get() && stateSocket != null && !stateSocket.isClosed()) {
                try {
                    DatagramPacket pkt = new DatagramPacket(buf, buf.length);
                    stateSocket.receive(pkt);
                    lastStateAt = System.currentTimeMillis();
                    String raw = new String(pkt.getData(), 0, pkt.getLength(), StandardCharsets.UTF_8).trim();
                    if (!raw.isEmpty()) {
                        JSObject evt = new JSObject();
                        evt.put("raw", raw);
                        notifyListeners("telemetryRaw", evt);
                    }
                } catch (IOException ignored) {
                    // Timeout normal
                }
            }
        }, "tello-state-rx");
        stateRxThread.start();
    }

    private void startVideoReceiver() {
        videoRxThread = new Thread(() -> {
            byte[] buf = new byte[4096];
            ByteArrayOutputStream frameBuf = new ByteArrayOutputStream(65536);

            while (running.get() && videoSocket != null && !videoSocket.isClosed()) {
                try {
                    DatagramPacket pkt = new DatagramPacket(buf, buf.length);
                    videoSocket.receive(pkt);
                    int len = pkt.getLength();
                    if (len <= 0) continue;

                    lastVideoAt = System.currentTimeMillis();
                    frameBuf.write(pkt.getData(), 0, len);

                    // Los paquetes UDP de video del Tello son de 1460 bytes; el final de frame es < 1460
                    if (len < 1460) {
                        byte[] accessUnit = frameBuf.toByteArray();
                        frameBuf.reset();
                        feedH264ToDecoder(accessUnit);
                    } else if (frameBuf.size() > 350_000) {
                        frameBuf.reset();
                    }
                } catch (IOException ignored) {
                    // Timeout normal
                }
            }
        }, "tello-video-rx");
        videoRxThread.start();
    }

    private void startHardwareDecoder() {
        synchronized (decoderLock) {
            if (h264Decoder != null) return;
            try {
                MediaFormat format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, 960, 720);
                format.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Flexible);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    format.setInteger(MediaFormat.KEY_LOW_LATENCY, 1);
                }

                MediaCodec codec = MediaCodec.createDecoderByType(MediaFormat.MIMETYPE_VIDEO_AVC);
                codec.configure(format, null, null, 0);
                codec.start();

                h264Decoder = codec;
                hardwareDecoderAvailable = true;
                decoderRunning.set(true);

                decoderOutputThread = new Thread(this::drainDecoderOutput, "tello-h264-out");
                decoderOutputThread.start();
                Log.i(TAG, "Decodificador H.264 por hardware MediaCodec iniciado.");
            } catch (Exception e) {
                Log.w(TAG, "MediaCodec no disponible: " + e.getMessage());
                hardwareDecoderAvailable = false;
                h264Decoder = null;
            }
        }
    }

    private void feedH264ToDecoder(byte[] data) {
        if (data == null || data.length < 4) return;
        synchronized (decoderLock) {
            if (h264Decoder == null || !decoderRunning.get()) return;
            try {
                int inIndex = h264Decoder.dequeueInputBuffer(8000);
                if (inIndex >= 0) {
                    ByteBuffer inputBuffer = h264Decoder.getInputBuffer(inIndex);
                    if (inputBuffer != null) {
                        inputBuffer.clear();
                        if (data.length <= inputBuffer.remaining()) {
                            inputBuffer.put(data);
                            h264Decoder.queueInputBuffer(inIndex, 0, data.length, System.nanoTime() / 1000L, 0);
                        } else {
                            h264Decoder.queueInputBuffer(inIndex, 0, 0, 0, 0);
                        }
                    }
                }
            } catch (Exception e) {
                Log.w(TAG, "Advertencia feed H.264: " + e.getMessage());
            }
        }
    }

    private void drainDecoderOutput() {
        MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
        while (decoderRunning.get()) {
            MediaCodec codec;
            synchronized (decoderLock) {
                codec = h264Decoder;
            }
            if (codec == null) break;

            try {
                int outIndex = codec.dequeueOutputBuffer(info, 25000);
                if (outIndex >= 0) {
                    long now = System.currentTimeMillis();
                    if (now - lastFrameEmitAt >= FRAME_THROTTLE_MS) {
                        Image image = codec.getOutputImage(outIndex);
                        if (image != null) {
                            try {
                                byte[] jpeg = yuv420ImageToJpeg(image, 68);
                                if (jpeg != null && jpeg.length > 0) {
                                    lastFrameEmitAt = now;
                                    String b64 = Base64.encodeToString(jpeg, Base64.NO_WRAP);
                                    JSObject evt = new JSObject();
                                    evt.put("data", b64);
                                    notifyListeners("videoFrame", evt);
                                }
                            } finally {
                                image.close();
                            }
                        }
                    }
                    codec.releaseOutputBuffer(outIndex, false);
                }
            } catch (Exception e) {
                Log.w(TAG, "Advertencia salida MediaCodec: " + e.getMessage());
            }
        }
    }

    private byte[] yuv420ImageToJpeg(Image image, int quality) {
        try {
            int width = image.getWidth();
            int height = image.getHeight();
            Image.Plane[] planes = image.getPlanes();
            if (planes.length < 3) return null;

            byte[] nv21 = new byte[width * height * 3 / 2];

            // Plano Y
            ByteBuffer yBuf = planes[0].getBuffer();
            int yRowStride = planes[0].getRowStride();
            int pos = 0;
            for (int row = 0; row < height; row++) {
                yBuf.position(row * yRowStride);
                int toRead = Math.min(width, yBuf.remaining());
                yBuf.get(nv21, pos, toRead);
                pos += width;
            }

            // Planos V y U intercalados para NV21
            ByteBuffer uBuf = planes[1].getBuffer();
            ByteBuffer vBuf = planes[2].getBuffer();
            int uRowStride = planes[1].getRowStride();
            int vRowStride = planes[2].getRowStride();
            int uPixelStride = planes[1].getPixelStride();
            int vPixelStride = planes[2].getPixelStride();
            int chromaH = height / 2;
            int chromaW = width / 2;

            for (int row = 0; row < chromaH; row++) {
                for (int col = 0; col < chromaW; col++) {
                    int vIndex = row * vRowStride + col * vPixelStride;
                    int uIndex = row * uRowStride + col * uPixelStride;
                    nv21[pos++] = vBuf.get(vIndex);
                    nv21[pos++] = uBuf.get(uIndex);
                }
            }

            YuvImage yuvImage = new YuvImage(nv21, ImageFormat.NV21, width, height, null);
            ByteArrayOutputStream out = new ByteArrayOutputStream(width * height / 4);
            yuvImage.compressToJpeg(new Rect(0, 0, width, height), quality, out);
            return out.toByteArray();
        } catch (Exception e) {
            return null;
        }
    }

    private void stopHardwareDecoder() {
        decoderRunning.set(false);
        synchronized (decoderLock) {
            if (h264Decoder != null) {
                try {
                    h264Decoder.stop();
                } catch (Exception ignored) {
                }
                try {
                    h264Decoder.release();
                } catch (Exception ignored) {
                }
                h264Decoder = null;
            }
        }
    }

    private void startStatusHeartbeat() {
        statusThread = new Thread(() -> {
            while (running.get()) {
                notifyListeners("bridgeStatus", buildStatusObject());
                try {
                    Thread.sleep(1000);
                } catch (InterruptedException e) {
                    break;
                }
            }
        }, "tello-status-hb");
        statusThread.start();
    }

    private JSObject buildStatusObject() {
        long now = System.currentTimeMillis();
        JSObject obj = new JSObject();
        obj.put("udpCommandReady", udpCommandReady);
        obj.put("udpStateActive", now - lastStateAt < 2500);
        obj.put("udpVideoActive", now - lastVideoAt < 2500);
        obj.put("externalRelayConnected", connected);
        obj.put("ffmpegAvailable", hardwareDecoderAvailable);
        obj.put("wifiNetworkBound", wifiNetworkBound);
        obj.put("telloIp", telloIp);
        obj.put("lastCommandResponse", lastCommandResponse);
        return obj;
    }

    private void stopAll() {
        running.set(false);
        connected = false;
        udpCommandReady = false;
        stopHardwareDecoder();

        if (cmdSocket != null) {
            cmdSocket.close();
            cmdSocket = null;
        }
        if (stateSocket != null) {
            stateSocket.close();
            stateSocket = null;
        }
        if (videoSocket != null) {
            videoSocket.close();
            videoSocket = null;
        }
        if (wifiCallback != null) {
            try {
                ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
                if (cm != null) cm.unregisterNetworkCallback(wifiCallback);
            } catch (Exception ignored) {
            }
            wifiCallback = null;
        }
        while (!pendingCmdCalls.isEmpty()) {
            PluginCall c = pendingCmdCalls.poll();
            if (c != null) {
                JSObject out = new JSObject();
                out.put("ok", false);
                out.put("response", "Conexión cerrada");
                c.resolve(out);
            }
        }
    }

    @Override
    protected void handleOnDestroy() {
        stopAll();
        sendExecutor.shutdownNow();
        super.handleOnDestroy();
    }
}
