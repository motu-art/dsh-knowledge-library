package art.motu.knowledgecapture;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipDescription;
import android.content.ClipboardManager;
import android.util.Base64;

import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Bridge the study's explicit clipboard operations through a focused, shell-protected activity. */
public final class ClipboardActivity extends Activity {
    private static final Pattern LINK = Pattern.compile("https://(?:v\\.douyin\\.com/[A-Za-z0-9_-]+/?|www\\.douyin\\.com/video/[0-9]+)");
    private boolean handled;

    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (!focused || handled) return;
        handled = true;
        ClipboardManager clipboard = getSystemService(ClipboardManager.class);
        String operation = getIntent().getStringExtra("clipboard");
        if ("read".equals(operation)) {
            ClipDescription description = clipboard.getPrimaryClipDescription();
            if (description != null && description.getTimestamp() >= CaptureService.linkRequestedAt) {
                CaptureService.copiedLink = readLink(clipboard.getPrimaryClip());
            }
        } else if ("topic".equals(operation)) {
            String encoded = getIntent().getStringExtra("topic");
            if (encoded != null && encoded.matches("[A-Za-z0-9_-]{1,512}")) {
                String topic = new String(Base64.decode(encoded, Base64.URL_SAFE), StandardCharsets.UTF_8);
                clipboard.setPrimaryClip(ClipData.newPlainText("Motu 学习主题", topic));
            }
        }
        finish();
    }

    private static String readLink(ClipData clip) {
        if (clip == null || clip.getItemCount() == 0) return "";
        CharSequence item = clip.getItemAt(0).getText();
        if (item == null) return "";
        Matcher match = LINK.matcher(item);
        return match.find() ? match.group() : "";
    }
}
