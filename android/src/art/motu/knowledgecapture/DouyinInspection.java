package art.motu.knowledgecapture;

import android.app.Instrumentation;
import android.app.UiAutomation;
import android.graphics.Rect;
import android.net.LocalServerSocket;
import android.net.LocalSocket;
import android.os.Bundle;
import android.view.accessibility.AccessibilityNodeInfo;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

/** Read Douyin controls through Android's USB-authorized instrumentation session. */
public final class DouyinInspection extends Instrumentation {
    private static final String DOUYIN = "com.ss.android.ugc.aweme";

    @Override public void onCreate(Bundle arguments) {
        super.onCreate(arguments);
        start();
    }

    @Override public void onStart() {
        try (LocalServerSocket server = new LocalServerSocket("motu_knowledge_douyin_ui")) {
            boolean running = true;
            while (running) {
                try (LocalSocket client = server.accept()) {
                    if (client.getPeerCredentials().getUid() != 2000) continue;
                    client.setSoTimeout(3000);
                    var command = new DataInputStream(client.getInputStream()).readUTF();
                    String result = "";
                    if (command.equals("stop")) running = false;
                    if (command.equals("nodes")) {
                        try {
                            UiAutomation automation = getUiAutomation(UiAutomation.FLAG_DONT_SUPPRESS_ACCESSIBILITY_SERVICES);
                            result = automation == null ? "disconnected" : snapshot(automation);
                        } catch (IllegalStateException disconnected) {
                            android.util.Log.w("MotuInspection", "Android disconnected UI automation", disconnected);
                            result = "disconnected";
                        }
                    }
                    byte[] data = result.getBytes(StandardCharsets.UTF_8);
                    var output = new DataOutputStream(client.getOutputStream());
                    output.writeInt(data.length);
                    output.write(data);
                    output.flush();
                } catch (IOException failure) {
                    android.util.Log.w("MotuInspection", "Could not read the USB request", failure);
                }
            }
        } catch (IOException failure) {
            android.util.Log.e("MotuInspection", "Could not open the USB inspection socket", failure);
            finish(1, new Bundle());
            return;
        }
        finish(0, new Bundle());
    }

    private static String snapshot(UiAutomation automation) throws IOException {
        AccessibilityNodeInfo root = automation.getRootInActiveWindow();
        if (root == null) return "unavailable";
        try {
            if (root.getPackageName() == null || !DOUYIN.contentEquals(root.getPackageName())) return "unavailable";
            JSONArray nodes = new JSONArray();
            visit(root, nodes, 0, new int[] { 0 });
            return nodes.toString();
        } catch (JSONException failure) {
            throw new IOException("Could not serialize Douyin controls", failure);
        } finally {
            root.recycle();
        }
    }

    private static void visit(AccessibilityNodeInfo node, JSONArray output, int depth, int[] visited) throws JSONException {
        if (depth > 32 || ++visited[0] > 1200 || output.length() >= 90) return;
        if (node.isVisibleToUser() && node.getPackageName() != null && DOUYIN.contentEquals(node.getPackageName())) {
            Rect box = new Rect();
            node.getBoundsInScreen(box);
            String label = shortText(node.getText());
            if (label.isEmpty()) label = shortText(node.getContentDescription());
            String id = shortText(node.getViewIdResourceName());
            if (!box.isEmpty() && (!label.isEmpty() || node.isEditable())) {
                output.put(new JSONObject().put("label", label).put("id", id)
                    .put("editable", node.isEditable()).put("center", new JSONArray().put(box.centerX()).put(box.centerY())));
            }
        }
        for (int index = 0; index < node.getChildCount(); index++) {
            AccessibilityNodeInfo child = node.getChild(index);
            if (child == null) continue;
            try { visit(child, output, depth + 1, visited); }
            finally { child.recycle(); }
            if (visited[0] >= 1200 || output.length() >= 90) break;
        }
    }

    private static String shortText(CharSequence value) {
        return value == null ? "" : value.subSequence(0, Math.min(value.length(), 220)).toString();
    }
}
