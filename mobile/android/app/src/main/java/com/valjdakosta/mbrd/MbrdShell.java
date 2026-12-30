package com.valjdakosta.mbrd;

import android.app.Activity;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ProviderInfo;
import android.net.Uri;
import android.os.Build;
import android.view.ViewTreeObserver;
import android.view.inputmethod.InputMethodManager;
import android.webkit.ServiceWorkerClient;
import android.webkit.ServiceWorkerController;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.widget.Toast;
import androidx.core.content.FileProvider;
import androidx.core.content.IntentCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Logger;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The shell's plugin (desktop twins: preload.ts and protocol.ts). load() runs
 * before the first page: it installs MbrdWebViewClient, the byte channel
 * (MbrdBytes) and the bridge script (mobile/bridge/, app origin and dev server
 * only). Also share, updates, app icon, and the "open" and "pause" events.
 */
@CapacitorPlugin(name = "MbrdShell")
public class MbrdShell extends Plugin {

    /** Where stage-web.mjs writes the bundle, beside public/ and not in it. */
    static final String BRIDGE_ASSET = "mbrd-bridge.js";
    /** Left in the bundle by stage-web.mjs. The boot JSON takes its place. */
    static final String BOOT_MARKER = "/*MBRD_BOOT*/{}";

    private static final Pattern MIME = Pattern.compile("^[a-z0-9.+-]+/[a-z0-9.+-]+$", Pattern.CASE_INSENSITIVE);

    private MbrdChromeClient camera;

    @Override
    public void load() {
        Context ctx = getContext();
        // An offer is retained for a page that listens late; "said" is not, it
        // answered a press.
        MbrdUpdate.onOffer((state, version, permille, note) -> {
            JSObject offer = new JSObject();
            offer.put("state", state);
            offer.put("version", version);
            offer.put("progress", permille / 1000.0);
            offer.put("note", note);
            notifyListeners("update", offer, !"said".equals(state));
        });
        MbrdBytes.clearStage(ctx);
        // What the last run shared. The app it went to has read it by now.
        MbrdRoot.deleteTree(shareDir(ctx));

        MbrdWebViewClient client = new MbrdWebViewClient(bridge, new MbrdRouter(ctx.getAssets()), ctx);
        bridge.setWebViewClient(client);
        camera = new MbrdChromeClient(bridge, photo -> {
            JSObject payload = new JSObject();
            payload.put("files", new JSArray().put(MbrdFiles.photo(photo)));
            notifyListeners("open", payload, true);
        });
        // Once Capacitor is done: it sets a client of its own after the plugins load.
        bridge.getWebView().post(() -> bridge.getWebView().setWebChromeClient(camera));
        MbrdHome.redraw(ctx);
        // A stale service worker's requests skip the WebView client: route them
        // the same. capacitor.config.json turns resolveServiceWorkerRequests
        // off, or loadWebView() replaces this.
        ServiceWorkerController.getInstance().setServiceWorkerClient(
            new ServiceWorkerClient() {
                @Override
                public WebResourceResponse shouldInterceptRequest(WebResourceRequest request) {
                    return client.intercept(request);
                }
            }
        );

        WebView webView = bridge.getWebView();
        Set<String> origins = new HashSet<>();
        origins.add(bridge.getScheme() + "://" + bridge.getHost());
        String serverUrl = bridge.getServerUrl();
        if (serverUrl != null) {
            Uri u = Uri.parse(serverUrl);
            origins.add(u.getScheme() + "://" + u.getAuthority());
        }
        try {
            if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
                WebViewCompat.addWebMessageListener(webView, "mbrdBytes", origins, new MbrdBytes(ctx));
            }
            if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
                String script = bridgeScript(ctx);
                if (script != null) WebViewCompat.addDocumentStartJavaScript(webView, script, origins);
            } else {
                // minWebViewVersion 110 is above the WebView that brought this,
                // so only a phone Capacitor already warned about gets here.
                Logger.warn(getLogTag(), "This WebView cannot run a document-start script, so the page runs as the website does.");
            }
        } catch (IllegalArgumentException e) {
            Logger.error(getLogTag(), "Could not attach the bridge", e);
        }
    }

    private String bridgeScript(Context ctx) {
        String src;
        try (InputStream in = ctx.getAssets().open(BRIDGE_ASSET)) {
            src = readAll(in);
        } catch (IOException e) {
            Logger.error(getLogTag(), "assets/" + BRIDGE_ASSET + " is missing. Run mobile/tools/stage-web.mjs", e);
            return null;
        }
        if (!src.contains(BOOT_MARKER)) {
            Logger.error(getLogTag(), "assets/" + BRIDGE_ASSET + " has no boot marker. Run mobile/tools/stage-web.mjs", null);
        }
        JSONObject boot = new JSONObject();
        try {
            boot.put("version", versionName(ctx));
            boot.put("packaged", (ctx.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) == 0);
            boot.put("arrayBuffers", WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_ARRAY_BUFFER));
        } catch (JSONException ignored) {
            // put() throws only for a non-finite number, and none is put.
        }
        return src.replace(BOOT_MARKER, boot.toString());
    }

    private static String versionName(Context ctx) {
        try {
            String v = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0).versionName;
            return v == null ? "" : v;
        } catch (Exception e) {
            return "";
        }
    }

    static String readAll(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        return out.toString(StandardCharsets.UTF_8.name());
    }

    // ---- startup notes --------------------------------------------------------

    /** The desktop's startupNote: names the folder after "Not now", and says
     *  where the boards of an earlier install are. */
    @PluginMethod
    public void startupNotes(PluginCall call) {
        String folder = MbrdRoot.cameBack()
            ? "Had mbrd before? Press Find old boards in the board list to get your boards back."
            : MbrdRoot.isPublic()
            ? ""
            : "mbrd is keeping your boards in " + MbrdRoot.boards().getPath() + ", inside the app, "
                + "so an uninstall would remove them. Allow file access at the next start to keep them in Documents/mbrd.";
        String crash = MbrdWebViewClient.takeCrashNote();
        JSObject r = new JSObject();
        r.put("note", folder.isEmpty() ? crash : crash.isEmpty() ? folder : folder + " " + crash);
        call.resolve(r);
    }

    // ---- the start screen -----------------------------------------------------

    /** Where the boot cover's word is (mobile/bridge/splash.ts, MbrdSplash). */
    @PluginMethod
    public void splash(PluginCall call) {
        float below = call.getFloat("below", 0f);
        float width = call.getFloat("width", 0f);
        if (getActivity() instanceof BoardActivity) {
            BoardActivity activity = (BoardActivity) getActivity();
            activity.runOnUiThread(() -> activity.pageReady(below, width));
        }
        call.resolve();
    }

    /** The board's dark or light, for the clock over it and for the next start:
     *  Android would follow the phone's. */
    @PluginMethod
    public void splashScheme(PluginCall call) {
        Activity activity = getActivity();
        boolean dark = call.getBoolean("dark", false);
        if (activity instanceof BoardActivity) activity.runOnUiThread(() -> ((BoardActivity) activity).boardDark(dark));
        if (activity != null && Build.VERSION.SDK_INT >= 31) {
            int theme = dark ? R.style.AppTheme_SplashDark : R.style.AppTheme_SplashLight;
            activity.runOnUiThread(() -> activity.getSplashScreen().setSplashScreenTheme(theme));
        }
        call.resolve();
    }

    // ---- incoming files and the pause ------------------------------------------

    /** One thread: a shared board is copied before it is delivered. */
    private static final ExecutorService INCOMING = Executors.newSingleThreadExecutor();

    /**
     * "Open with" and "Share to", as the "open" event, retained for a cold
     * start. True when the intent carried something.
     */
    boolean deliver(Intent intent) {
        if (intent == null) return false;
        String action = intent.getAction();
        List<Uri> uris = new ArrayList<>();
        String text = null;
        if (MbrdHome.ACTION.equals(action)) {
            fromHome(intent);
            return true;
        }
        String join = Intent.ACTION_VIEW.equals(action) ? joinIn(intent.getData()) : null;
        if (join != null) {
            JSObject command = new JSObject();
            command.put("name", join);
            notifyListeners("command", command, true);
            return true;
        }
        String board = MbrdHome.sharedTo(intent);
        if (Intent.ACTION_VIEW.equals(action)) {
            uris.add(intent.getData());
        } else if (Intent.ACTION_SEND.equals(action)) {
            Uri one = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri.class);
            if (one != null) uris.add(one);
            else text = intent.getStringExtra(Intent.EXTRA_TEXT);
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            List<Uri> list = IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri.class);
            if (list != null) uris.addAll(list);
        } else {
            return false;
        }
        // content:// only: a file:// URI names a private path.
        Context ctx = getContext();
        List<Uri> content = new ArrayList<>();
        for (Uri u : uris) {
            if (u != null && ContentResolver.SCHEME_CONTENT.equals(u.getScheme()) && !isOwn(ctx, u)) content.add(u);
        }
        String shared = text != null && !text.trim().isEmpty() ? text : null;
        if (content.isEmpty() && shared == null) return false;

        String type = intent.getType();
        INCOMING.execute(() -> {
            JSArray files = new JSArray();
            // First, so the page opens it and then adds the rest to it.
            JSObject to = board == null ? null : boardNamed(board);
            if (to != null) files.put(to);
            else if (board != null) say("That board is gone, so this went to the open one");
            for (Uri uri : content) {
                try {
                    files.put(MbrdFiles.incoming(ctx, uri, type));
                } catch (IOException | RuntimeException e) {
                    // Another app's provider throws what it likes, and uncaught it closes this one.
                    Logger.warn(getLogTag(), "could not take a shared file: " + e.getMessage());
                }
            }
            if (files.length() == 0 && shared == null) return;
            JSObject payload = new JSObject();
            payload.put("files", files);
            if (shared != null) payload.put("text", shared);
            notifyListeners("open", payload, true);
        });
        return true;
    }

    private static final Pattern JOIN = Pattern.compile("^mbrd://join/([0-9a-f]{32}\\.[\\w-]{22})/?$");

    /** A link to a shared board as the page wants it, or null. Any page can open
     *  one, so it is matched whole (desktop/argv.mts does the same). */
    private static String joinIn(Uri link) {
        Matcher m = JOIN.matcher(link == null ? "" : link.toString());
        return m.matches() ? "#join=" + m.group(1) : null;
    }

    /** A row of the app icon or a widget (MbrdHome). Any app can send one, so
     *  each word is matched and the board has to be one in the folder. */
    private void fromHome(Intent intent) {
        String what = intent.getStringExtra(MbrdHome.DO);
        if ("photo".equals(what)) {
            camera.takePhoto();
        } else if ("note".equals(what)) {
            JSObject command = new JSObject();
            command.put("name", "addNote");
            notifyListeners("command", command, true);
        }
        String board = intent.getStringExtra(MbrdHome.BOARD);
        if (board == null) return;
        INCOMING.execute(() -> {
            JSObject file = boardNamed(board);
            if (file == null) {
                say("That board is gone");
                return;
            }
            JSObject payload = new JSObject();
            payload.put("files", new JSArray().put(file));
            notifyListeners("open", payload, true);
        });
    }

    /** setDocument() in the bridge: the file of the board on screen, for "Last board". */
    @PluginMethod
    public void document(PluginCall call) {
        MbrdHome.opened(getContext(), new File(call.getString("path", "")).getName());
        call.resolve();
    }

    /** The page takes Android's focus, which it lacks until it is touched. Before a
     *  note opens and not after: the page's own focus moves on as it arrives, and
     *  a note that loses it closes. */
    @PluginMethod
    public void focus(PluginCall call) {
        bridge.getWebView().post(() -> {
            bridge.getWebView().requestFocus();
            call.resolve();
        });
    }

    /** The keyboard, for a note the page opened with no touch on it: Android
     *  raises it by itself only after one. */
    @PluginMethod
    public void keyboard(PluginCall call) {
        WebView view = bridge.getWebView();
        view.post(() -> raiseKeyboard(view));
        call.resolve();
    }

    private static void raiseKeyboard(WebView view) {
        if (!view.hasWindowFocus()) {
            // Still coming to the front, and refused until it is there.
            view.getViewTreeObserver().addOnWindowFocusChangeListener(new ViewTreeObserver.OnWindowFocusChangeListener() {
                @Override
                public void onWindowFocusChanged(boolean on) {
                    if (!on) return;
                    view.getViewTreeObserver().removeOnWindowFocusChangeListener(this);
                    view.post(() -> raiseKeyboard(view));
                }
            });
            return;
        }
        view.getContext().getSystemService(InputMethodManager.class).showSoftInput(view, 0);
    }

    private JSObject boardNamed(String name) {
        try {
            return MbrdFiles.folderBoard(name);
        } catch (IOException e) {
            Logger.warn(getLogTag(), "could not find a board: " + e.getMessage());
            return null;
        }
    }

    private void say(String words) {
        Activity activity = getActivity();
        if (activity != null) activity.runOnUiThread(() -> Toast.makeText(activity, words, Toast.LENGTH_LONG).show());
    }

    /**
     * A URI on this app's own providers. Another app must not make this one read
     * it and hand the bytes to the page.
     */
    @SuppressWarnings("deprecation")
    private static boolean isOwn(Context ctx, Uri uri) {
        String authority = uri.getAuthority();
        if (authority == null) return true;
        if (authority.equals(ctx.getPackageName() + ".fileprovider")) return true;
        ProviderInfo info = ctx.getPackageManager().resolveContentProvider(authority, 0);
        return info != null && ctx.getPackageName().equals(info.packageName);
    }

    /** A paused app may be killed, so the page flushes now (onClose in
     *  mobile/bridge/lifecycle.ts). Not retained: nothing to flush yet. */
    @Override
    protected void handleOnPause() {
        notifyListeners("pause", new JSObject());
        MbrdHome.front(getContext(), false);
    }

    @Override
    protected void handleOnResume() {
        MbrdHome.front(getContext(), true);
    }

    // ---- updates --------------------------------------------------------------

    /** updates.check() in the bridge; the answer comes as an "update" event. */
    @PluginMethod
    public void checkUpdates(PluginCall call) {
        Activity activity = getActivity();
        if (activity != null) MbrdUpdate.checkNow(activity);
        call.resolve();
    }

    /** updates.auto(), sent at every start and on change. */
    @PluginMethod
    public void autoUpdates(PluginCall call) {
        Boolean on = call.getBoolean("on");
        if (on != null) MbrdUpdate.setAuto(getContext(), on);
        call.resolve();
    }

    /** updates.install(); the page has saved the board first. */
    @PluginMethod
    public void installUpdate(PluginCall call) {
        Activity activity = getActivity();
        if (activity != null) MbrdUpdate.installNow(activity);
        call.resolve();
    }

    /** appIcon() in the bridge. */
    @PluginMethod
    public void appIcon(PluginCall call) {
        String id = call.getString("id");
        try {
            if (id != null) MbrdIcon.set(getContext(), id);
            call.resolve();
        } catch (PackageManager.NameNotFoundException | RuntimeException e) {
            call.reject("could not change the icon", e);
        }
    }

    // ---- share ----------------------------------------------------------------

    private static File shareDir(Context ctx) {
        return new File(ctx.getCacheDir(), "mbrd-share");
    }

    /**
     * The share sheet: text and link, or one staged file (xfer), in its own
     * folder so two shares never clash.
     */
    @PluginMethod
    public void share(PluginCall call) {
        Context ctx = getContext();
        String title = call.getString("title", "");
        String text = call.getString("text", "");
        String url = call.getString("url", "");
        String body = text.isEmpty() ? url : (url.isEmpty() ? text : text + "\n" + url);
        String xfer = call.getString("xfer", "");
        Intent send = new Intent(Intent.ACTION_SEND);
        if (!xfer.isEmpty()) {
            File staged = MbrdBytes.stagedFile(ctx, xfer);
            if (staged == null || !staged.isFile()) {
                call.reject("nothing staged");
                return;
            }
            File dir = new File(shareDir(ctx), xfer);
            File out = new File(dir, MbrdNames.safeName(call.getString("name", ""), "shared file"));
            if (!dir.mkdirs() || !staged.renameTo(out)) {
                call.reject("could not prepare the file to share");
                return;
            }
            Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", out);
            String mime = call.getString("mime", "");
            send.setType(mime != null && MIME.matcher(mime).matches() ? mime : "application/octet-stream");
            send.putExtra(Intent.EXTRA_STREAM, uri);
            // The chooser passes the read grant on only from the clip data.
            send.setClipData(ClipData.newRawUri(out.getName(), uri));
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            if (!body.isEmpty()) send.putExtra(Intent.EXTRA_TEXT, body);
        } else if (!body.isEmpty()) {
            send.setType("text/plain").putExtra(Intent.EXTRA_TEXT, body);
        } else {
            call.reject("nothing to share");
            return;
        }
        if (!title.isEmpty()) send.putExtra(Intent.EXTRA_SUBJECT, title);
        Intent chooser = Intent.createChooser(send, title.isEmpty() ? null : title);
        Activity activity = getActivity();
        activity.runOnUiThread(() -> {
            try {
                activity.startActivity(chooser);
                call.resolve();
            } catch (Exception e) {
                call.reject("no app can share this");
            }
        });
    }
}
