package art.motu.knowledgecapture;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioPlaybackCaptureConfiguration;
import android.media.AudioRecord;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.net.LocalServerSocket;
import android.net.LocalSocket;
import android.net.LocalSocketAddress;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;

import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.net.SocketException;
import java.util.Arrays;

/** Serve bounded, per-clip PCM from the authorized app over the USB debugging transport. */
public final class CaptureService extends Service {
    private static final int RATE = 16000;
    private static final int MAX_BYTES = RATE * 2 * 180;
    static final String DOUYIN = "com.ss.android.ugc.aweme";
    static final String CHANNELS = "com.tencent.mm";
    private static final int SHELL_UID = 2000;
    private static final String SOCKET = "motu_knowledge_audio";

    static volatile String copiedLink = "";
    static volatile long linkRequestedAt;

    private final byte[] samples = new byte[MAX_BYTES];
    private final Object lock = new Object();
    private MediaProjection projection;
    private AudioRecord recorder;
    private LocalServerSocket server;
    private String source;
    private volatile boolean running;
    private boolean recording;
    private long recordingEpoch;
    private int size;

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (running) return START_NOT_STICKY;
        source = intent == null ? null : intent.getStringExtra("source");
        if (!DOUYIN.equals(source) && !CHANNELS.equals(source)) {
            stopSelf();
            return START_NOT_STICKY;
        }
        NotificationManager notices = getSystemService(NotificationManager.class);
        notices.createNotificationChannel(new NotificationChannel("capture", "手机视频采集", NotificationManager.IMPORTANCE_LOW));
        Notification notification = new Notification.Builder(this, "capture")
            .setContentTitle("Motu 手机采集")
            .setContentText(CHANNELS.equals(source) ? "正在验证视频号播放音轨" : "只采集抖音的播放声音")
            .setSmallIcon(android.R.drawable.ic_btn_speak_now).setOngoing(true).build();
        startForeground(1, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION);
        try {
            Intent permission = intent == null ? null : intent.getParcelableExtra("projection");
            if (permission == null) throw new IllegalStateException("Missing capture permission");
            MediaProjectionManager manager = getSystemService(MediaProjectionManager.class);
            projection = manager.getMediaProjection(android.app.Activity.RESULT_OK, permission);
            projection.registerCallback(new MediaProjection.Callback() {
                @Override public void onStop() { stopSelf(); }
            }, new Handler(Looper.getMainLooper()));
            int appUid = getPackageManager().getApplicationInfo(source, 0).uid;
            var target = new AudioPlaybackCaptureConfiguration.Builder(projection)
                .addMatchingUid(appUid).addMatchingUsage(AudioAttributes.USAGE_MEDIA).build();
            var format = new AudioFormat.Builder().setSampleRate(RATE)
                .setChannelMask(AudioFormat.CHANNEL_IN_MONO).setEncoding(AudioFormat.ENCODING_PCM_16BIT).build();
            int minimum = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
            if (minimum <= 0) throw new IllegalStateException("The device does not support 16 kHz capture");
            recorder = new AudioRecord.Builder().setAudioFormat(format).setBufferSizeInBytes(Math.max(minimum, RATE))
                .setAudioPlaybackCaptureConfig(target).build();
            recorder.startRecording();
            server = new LocalServerSocket(SOCKET);
            running = true;
            new Thread(this::capture, "motu-audio").start();
            new Thread(this::serve, "motu-usb").start();
        } catch (Exception failure) {
            android.util.Log.e("MotuCapture", "Could not start playback capture", failure);
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    private void capture() {
        AudioRecord input = recorder;
        byte[] chunk = new byte[1600];
        while (running) {
            long epoch;
            synchronized (lock) { epoch = recordingEpoch; }
            int count = input.read(chunk, 0, chunk.length, AudioRecord.READ_BLOCKING);
            if (count < 0) {
                if (running) stopSelf();
                return;
            }
            synchronized (lock) {
                if (recording && epoch == recordingEpoch && count <= samples.length - size) {
                    System.arraycopy(chunk, 0, samples, size, count);
                    size += count;
                }
            }
        }
    }

    private void serve() {
        LocalServerSocket socket = server;
        while (running) {
            try (LocalSocket client = socket.accept()) {
                if (client.getPeerCredentials().getUid() != SHELL_UID) continue;
                client.setSoTimeout(3000);
                var input = new DataInputStream(client.getInputStream());
                var output = new DataOutputStream(client.getOutputStream());
                String command = input.readUTF();
                byte[] data = respond(command);
                output.writeInt(data.length);
                output.write(data);
                output.flush();
                if (command.equals("stop")) {
                    running = false;
                    stopSelf();
                }
            } catch (SocketException failure) {
                if (running) android.util.Log.w("MotuCapture", "USB connection interrupted", failure);
            } catch (IOException failure) {
                if (running) android.util.Log.w("MotuCapture", "Could not return capture data", failure);
            }
        }
    }

    private byte[] respond(String command) {
        if (command.equals("status")) return source.getBytes(java.nio.charset.StandardCharsets.UTF_8);
        if (command.equals("link")) return copiedLink.getBytes(java.nio.charset.StandardCharsets.UTF_8);
        if (command.equals("prepare-link")) {
            copiedLink = "";
            linkRequestedAt = System.currentTimeMillis();
        }
        synchronized (lock) {
            if (command.equals("position")) return java.nio.ByteBuffer.allocate(4).putInt(size).array();
            if (command.equals("begin")) {
                size = 0;
                recordingEpoch++;
                recording = true;
            } else if (command.equals("finish")) {
                recording = false;
                recordingEpoch++;
            } else if (command.startsWith("take:")) {
                String position = command.substring(5);
                if (!position.matches("[0-9]{1,7}")) return new byte[0];
                int start = Integer.parseInt(position);
                if (start % 2 == 0 && start <= size) {
                    return Arrays.copyOfRange(samples, start, Math.min(size, start + RATE * 2 * 3));
                }
            }
        }
        return new byte[0];
    }

    @Override public void onDestroy() {
        boolean listening = running;
        running = false;
        if (server != null) {
            if (listening) {
                try (LocalSocket wake = new LocalSocket()) { wake.connect(new LocalSocketAddress(SOCKET)); }
                catch (IOException failure) { android.util.Log.w("MotuCapture", "Could not wake the USB listener", failure); }
            }
            try { server.close(); }
            catch (IOException failure) { android.util.Log.w("MotuCapture", "USB socket close failed", failure); }
        }
        if (recorder != null) {
            if (recorder.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) recorder.stop();
            recorder.release();
        }
        if (projection != null) projection.stop();
        super.onDestroy();
    }
}
