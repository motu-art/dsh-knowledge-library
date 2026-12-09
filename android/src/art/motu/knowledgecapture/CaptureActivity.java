package art.motu.knowledgecapture;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.projection.MediaProjectionManager;
import android.os.Bundle;
import android.widget.Button;
import android.widget.LinearLayout;

/** Request Android's playback capture permission. */
public final class CaptureActivity extends Activity {
    private String source;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        if (state != null) source = state.getString("source");
        LinearLayout actions = new LinearLayout(this);
        actions.setOrientation(LinearLayout.VERTICAL);
        actions.addView(captureButton("授权采集抖音播放声音", CaptureService.DOUYIN));
        actions.addView(captureButton("授权采集视频号播放声音", CaptureService.CHANNELS));
        setContentView(actions);
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        state.putString("source", source);
    }

    private Button captureButton(String label, String packageName) {
        Button button = new Button(this);
        button.setText(label);
        button.setOnClickListener(view -> {
            source = packageName;
            if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(new String[] { Manifest.permission.RECORD_AUDIO }, 1);
            } else requestProjection();
        });
        return button;
    }

    @Override public void onRequestPermissionsResult(int request, String[] names, int[] results) {
        super.onRequestPermissionsResult(request, names, results);
        if (request == 1 && results.length == 1 && results[0] == PackageManager.PERMISSION_GRANTED) requestProjection();
    }

    private void requestProjection() {
        MediaProjectionManager manager = getSystemService(MediaProjectionManager.class);
        startActivityForResult(manager.createScreenCaptureIntent(), 2);
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == 2 && result == RESULT_OK && data != null && source != null) {
            Intent service = new Intent(this, CaptureService.class);
            service.putExtra("projection", data);
            service.putExtra("source", source);
            startForegroundService(service);
            finish();
        }
    }
}
