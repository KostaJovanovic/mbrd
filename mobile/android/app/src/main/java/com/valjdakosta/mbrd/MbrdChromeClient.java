package com.valjdakosta.mbrd;

import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.webkit.ValueCallback;
import android.webkit.WebView;
import android.widget.Toast;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.PickVisualMediaRequest;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.content.FileProvider;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebChromeClient;
import java.io.File;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.function.Consumer;

/**
 * Capacitor's client, with the page's file input opening the camera or the
 * phone's photo picker when it asks for pictures (pickPhotos() and takePhoto()
 * in import/drop.ts). Neither needs a permission: the camera app writes into one
 * file handed to it, and the picker gives only what was chosen.
 *
 * A photo is kept even when Android ends this app behind the camera: the file is
 * remembered, and one nobody waits for lands on the board (`taken`).
 */
final class MbrdChromeClient extends BridgeWebChromeClient {

    private static final String PENDING = "camera";
    private static final long KEEP_MS = 24L * 60 * 60 * 1000;

    private final Context ctx;
    private final Consumer<File> taken;
    private final ActivityResultLauncher<Uri> camera;
    private final ActivityResultLauncher<PickVisualMediaRequest> one;
    private final ActivityResultLauncher<PickVisualMediaRequest> many;
    /** The page's file input, waiting for its files. */
    private ValueCallback<Uri[]> waiting;

    MbrdChromeClient(Bridge bridge, Consumer<File> taken) {
        super(bridge);
        ctx = bridge.getContext();
        this.taken = taken;
        camera = bridge.registerForActivityResult(new ActivityResultContracts.TakePicture(), this::shot);
        one = bridge.registerForActivityResult(new ActivityResultContracts.PickVisualMedia(),
            uri -> answer(uri == null ? null : new Uri[] { uri }));
        many = bridge.registerForActivityResult(new ActivityResultContracts.PickMultipleVisualMedia(),
            uris -> answer(uris.isEmpty() ? null : uris.toArray(new Uri[0])));
        // The page reads a photo as it lands, so a day is plenty.
        File[] old = folder().listFiles(f -> System.currentTimeMillis() - f.lastModified() > KEEP_MS);
        if (old != null) for (File f : old) MbrdRoot.deleteTree(f);
    }

    @Override
    public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
        String[] types = String.join(",", params.getAcceptTypes()).split(",");
        boolean pictures = false, clips = false, others = false;
        for (String type : types) {
            if (type.trim().startsWith("image/")) pictures = true;
            else if (type.trim().startsWith("video/")) clips = true;
            else others = true;
        }
        if (others) return super.onShowFileChooser(view, callback, params);
        // The page is told of the last one before another is asked for.
        answer(null);
        waiting = callback;
        if (params.isCaptureEnabled()) {
            takePhoto();
            return true;
        }
        PickVisualMediaRequest request = new PickVisualMediaRequest.Builder()
            .setMediaType(pictures && clips ? ActivityResultContracts.PickVisualMedia.ImageAndVideo.INSTANCE
                : clips ? ActivityResultContracts.PickVisualMedia.VideoOnly.INSTANCE
                : ActivityResultContracts.PickVisualMedia.ImageOnly.INSTANCE)
            .build();
        try {
            (params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE ? many : one).launch(request);
        } catch (ActivityNotFoundException e) {
            answer(null);
        }
        return true;
    }

    private void answer(Uri[] uris) {
        ValueCallback<Uri[]> to = waiting;
        waiting = null;
        if (to != null) to.onReceiveValue(uris);
    }

    // ---- the camera -----------------------------------------------------------

    private File folder() {
        return new File(ctx.getCacheDir(), "mbrd-camera");
    }

    private Uri uriOf(File file) {
        return FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", file);
    }

    private SharedPreferences prefs() {
        return ctx.getSharedPreferences(MbrdHome.PREFS, Context.MODE_PRIVATE);
    }

    /** The camera, for the page's file input or for the app icon's "Take photo". */
    void takePhoto() {
        // A folder each, so two photos in one minute keep one plain name. No
        // colon, which Windows refuses.
        File dir = new File(folder(), UUID.randomUUID().toString());
        File file = new File(dir, "Photo " + new SimpleDateFormat("d MMM HH.mm", Locale.UK).format(new Date()) + ".jpg");
        if (!dir.mkdirs()) {
            answer(null);
            return;
        }
        // commit(), not apply(): the camera may be the end of this process.
        prefs().edit().putString(PENDING, file.getPath()).commit();
        try {
            camera.launch(uriOf(file));
        } catch (ActivityNotFoundException e) {
            Toast.makeText(ctx, "This phone has no camera app", Toast.LENGTH_LONG).show();
            answer(null);
        }
    }

    private void shot(boolean kept) {
        String path = prefs().getString(PENDING, "");
        prefs().edit().remove(PENDING).apply();
        File file = new File(path);
        boolean there = kept && file.length() > 0;
        if (waiting != null) answer(there ? new Uri[] { uriOf(file) } : null);
        else if (there) taken.accept(file);
    }
}
