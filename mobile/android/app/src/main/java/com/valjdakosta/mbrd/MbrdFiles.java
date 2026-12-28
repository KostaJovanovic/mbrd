package com.valjdakosta.mbrd;

import android.app.Activity;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Environment;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.view.WindowManager;
import android.webkit.MimeTypeMap;
import android.webkit.WebResourceResponse;
import android.widget.EditText;
import android.widget.FrameLayout;
import androidx.activity.result.ActivityResult;
import androidx.appcompat.app.AlertDialog;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Save, Open and Import. Desktop twin: desktop/files.ts, and its rule: the page
 * never names a path this side did not produce. Here that is a .mbrd file
 * directly in one of MbrdRoot's folders (never a hidden one, so never the
 * store or the bin), or one this plugin handed out. checked() is that rule, for
 * MbrdBytes' "file" and "append" targets and for MbrdBoards too.
 *
 * A file goes to the page as a token, which the bridge fetches from
 * /__mbrd/file/<token>. pickOpen copies a board from anywhere into this run's
 * folder, "name (2).mbrd" on a clash, and a transfer into the cache, since it is
 * read once and is no board. pickImport streams the pictures, clips and
 * documents it is given and copies nothing: their bytes go into the store.
 */
@CapacitorPlugin(name = "MbrdFiles")
public class MbrdFiles extends Plugin {

    private static final String BOARD_EXT = ".mbrd";

    /** Canonical paths handed out by this process. Grows, as desktop/files.ts's does. */
    private static final Set<String> KNOWN = Collections.synchronizedSet(new HashSet<>());

    /** Rolling copies versions() handed out: read() takes them and nothing that
     *  writes does, so the page can never overwrite a backup. */
    private static final Set<String> READ_ONLY = Collections.synchronizedSet(new HashSet<>());

    /** A file, or a content:// document, the page may fetch once it has the token. */
    private static final class Handed {

        final File file;
        final Uri uri;
        /** Where in `file` the bytes start: past 0 only for tail() and parts(). */
        final long from;
        /** How many bytes to serve: to the end of the file but for parts(). */
        final long length;

        Handed(File file, Uri uri) {
            this(file, uri, 0);
        }

        Handed(File file, Uri uri, long from) {
            this(file, uri, from, Long.MAX_VALUE);
        }

        Handed(File file, Uri uri, long from, long length) {
            this.file = file;
            this.uri = uri;
            this.from = from;
            this.length = length;
        }
    }

    /** Unfetched tokens; each serves once. 1024, so a share of 500 pictures
     *  (MAX_FILES, import/drop.ts) cannot evict its own tokens. */
    private static final Map<String, Handed> TOKENS = Collections.synchronizedMap(
        new LinkedHashMap<String, Handed>(16, 0.75f, false) {
            @Override
            protected boolean removeEldestEntry(Map.Entry<String, Handed> eldest) {
                return size() > 1024;
            }
        }
    );

    private static final ExecutorService IO = Executors.newSingleThreadExecutor();

    // ---- the rule -------------------------------------------------------------

    /** The file a page-supplied path names, or an IOException when this side did
     *  not produce it. */
    static File checked(String path) throws IOException {
        if (path == null || path.isEmpty()) throw new IOException("that file was not opened by this app");
        File file = new File(path).getCanonicalFile();
        if (KNOWN.contains(file.getPath())) return file;
        // Only a board directly in a board folder: a picture, a folder, or a
        // file in a subfolder there is somebody's own, and not the page's.
        for (File root : MbrdRoot.boardRoots()) {
            if (MbrdNames.isFolderBoard(root, file)) return file;
        }
        // A transfer that waited for an update is asked for by a new process.
        if (MbrdNames.isTransfer(file.getName()) && MbrdRoot.transfers().getCanonicalFile().equals(file.getParentFile())) return file;
        throw new IOException("that file was not opened by this app");
    }

    private static String token(Handed handed) {
        String token = UUID.randomUUID().toString();
        TOKENS.put(token, handed);
        return token;
    }

    /** GET /__mbrd/file/<token>: the file's bytes, streamed, not copied. */
    static WebResourceResponse serve(Context ctx, String token) {
        Handed h = TOKENS.remove(token);
        if (h == null) return MbrdWebViewClient.status(404);
        try {
            InputStream in;
            if (h.file != null) {
                FileInputStream f = new FileInputStream(h.file);
                if (h.from > 0) f.getChannel().position(h.from);
                in = h.length == Long.MAX_VALUE ? f : new Part(f, h.length);
            } else {
                in = ctx.getContentResolver().openInputStream(h.uri);
            }
            if (in == null) return MbrdWebViewClient.status(404);
            return new WebResourceResponse("application/octet-stream", null, 200, "OK", MbrdWebViewClient.noStore(), in);
        } catch (IOException | SecurityException e) {
            return MbrdWebViewClient.status(404);
        }
    }

    /** The first `left` bytes of a stream already at its start. */
    private static final class Part extends FilterInputStream {

        private long left;

        Part(InputStream in, long length) {
            super(in);
            left = length;
        }

        @Override
        public int read() throws IOException {
            int b = left > 0 ? super.read() : -1;
            if (b >= 0) left--;
            return b;
        }

        @Override
        public int read(byte[] b, int off, int len) throws IOException {
            if (len == 0) return 0;
            int n = left > 0 ? super.read(b, off, (int) Math.min(len, left)) : -1;
            if (n > 0) left -= n;
            return n;
        }

        @Override
        public long skip(long n) throws IOException {
            long s = super.skip(Math.min(n, left));
            left -= s;
            return s;
        }

        @Override
        public int available() throws IOException {
            return (int) Math.min(super.available(), left);
        }
    }

    /** Past this a board goes in PARTS pieces, side by side: one WebView stream
     *  is slow. */
    private static final long PARTS_FROM = 8L << 20;
    private static final int PARTS = 6;

    private static JSArray parts(File file) {
        long size = file.length(), step = (size + PARTS - 1) / PARTS;
        JSArray tokens = new JSArray();
        for (long at = 0; at < size; at += step) tokens.put(token(new Handed(file, null, at, Math.min(step, size - at))));
        return tokens;
    }

    private static JSObject described(String name, String path, String token) {
        JSObject o = new JSObject();
        o.put("name", name);
        o.put("path", path);
        o.put("token", token);
        return o;
    }

    private static JSObject fileResult(File file) {
        KNOWN.add(file.getPath());
        JSObject r = new JSObject();
        JSObject o = described(file.getName(), file.getPath(), token(new Handed(file, null)));
        if (file.length() > PARTS_FROM) o.put("parts", parts(file));
        r.put("file", o);
        return r;
    }

    // ---- Save -----------------------------------------------------------------

    /** A native "Save as": a name field in this run's folder, and a question
     *  before it replaces a file. Resolves { name, path }, or {} when cancelled. */
    @PluginMethod
    public void pickSave(PluginCall call) {
        String suggested = MbrdNames.safeName(call.getString("suggested", ""), "board" + BOARD_EXT);
        File dir = MbrdRoot.boards();
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        getActivity().runOnUiThread(() -> askName(call, dir, suggested, suggested));
    }

    private void askName(PluginCall call, File dir, String name, String suggested) {
        Activity activity = getActivity();
        EditText field = new EditText(activity);
        field.setSingleLine(true);
        field.setText(name);
        String ext = MbrdNames.extension(name);
        field.setSelection(0, name.length() - ext.length());
        FrameLayout wrap = new FrameLayout(activity);
        int pad = Math.round(20 * activity.getResources().getDisplayMetrics().density);
        wrap.setPadding(pad, 0, pad, 0);
        wrap.addView(field);
        AlertDialog dialog = new AlertDialog.Builder(activity)
            .setTitle("Save as")
            .setMessage(MbrdRoot.isPublic() ? "In Documents/" + dir.getName() : "In the app's own folder")
            .setView(wrap)
            .setPositiveButton("Save", (d, w) -> chosen(call, dir, field.getText().toString(), suggested))
            .setNegativeButton("Cancel", (d, w) -> call.resolve())
            .setOnCancelListener(d -> call.resolve())
            .create();
        if (dialog.getWindow() != null) dialog.getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE);
        dialog.show();
    }

    private void chosen(PluginCall call, File dir, String typed, String suggested) {
        String name = MbrdNames.safeName(typed, "");
        if (name.isEmpty()) {
            call.resolve();
            return;
        }
        // The kind of file stays what the page asked for: a board stays .mbrd.
        String ext = MbrdNames.extension(suggested);
        if (!ext.isEmpty() && !name.toLowerCase(Locale.ROOT).endsWith(ext.toLowerCase(Locale.ROOT))) name += ext;
        // An earlier install's file: this one cannot replace it, so take the next name.
        File taken = new File(dir, name);
        if (taken.exists() && !taken.canRead()) name = MbrdNames.freeName(dir, name);
        File file = new File(dir, name);
        if (!file.exists()) {
            saved(call, file);
            return;
        }
        String finalName = name;
        new AlertDialog.Builder(getActivity())
            .setTitle("Replace " + name + "?")
            .setMessage("A file with this name is already in the folder.")
            .setPositiveButton("Replace", (d, w) -> saved(call, file))
            .setNegativeButton("Cancel", (d, w) -> askName(call, dir, finalName, suggested))
            .setOnCancelListener(d -> askName(call, dir, finalName, suggested))
            .show();
    }

    private void saved(PluginCall call, File file) {
        try {
            File canonical = file.getCanonicalFile();
            KNOWN.add(canonical.getPath());
            JSObject r = new JSObject();
            r.put("name", canonical.getName());
            r.put("path", canonical.getPath());
            call.resolve(r);
        } catch (IOException e) {
            call.reject(e.getMessage());
        }
    }

    // ---- Open -----------------------------------------------------------------

    @PluginMethod
    public void pickOpen(PluginCall call) {
        // Android has no type for .mbrd, so the picker shows everything and
        // adopt() decides by the name or the ZIP magic.
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
        startActivityForResult(call, intent, "openDone");
    }

    @ActivityCallback
    private void openDone(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri uri = result.getResultCode() == Activity.RESULT_OK && result.getData() != null ? result.getData().getData() : null;
        if (uri == null) {
            call.resolve();
            return;
        }
        Context ctx = getContext();
        IO.execute(() -> {
            try {
                call.resolve(fileResult(adopt(ctx, uri)));
            } catch (IOException | SecurityException e) {
                call.reject(e.getMessage());
            }
        });
    }

    /** The board as a file in this run's folder: itself, or the same-named file
     *  with the same bytes (so a file manager's URI does not make "(2)" on
     *  every tap), else a copy. A transfer's copy goes in the cache. */
    static File adopt(Context ctx, Uri uri) throws IOException {
        File direct = directFile(ctx, uri);
        if (direct != null) return direct;
        String name = displayName(ctx, uri);
        boolean transfer = MbrdNames.isTransfer(name);
        boolean named = transfer || name.toLowerCase(Locale.ROOT).endsWith(BOARD_EXT);
        // The ZIP magic decides only for a name with no extension, as in
        // incoming(): every .zip, .docx and .apk starts with it.
        if (!named && !(MbrdNames.extension(name).isEmpty() && isZip(ctx, uri))) {
            throw new IOException(name + " is not an mbrd board");
        }
        File dir = transfer ? MbrdRoot.transfers() : MbrdRoot.boards();
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        String safe = MbrdNames.safeName(name, "board" + BOARD_EXT);
        if (!named) safe += BOARD_EXT;
        File tmp = copyIn(ctx, uri, dir, name);
        File same = new File(dir, safe);
        if (MbrdRoot.sameBytes(same, tmp)) {
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
            return same.getCanonicalFile();
        }
        // Named and taken under the lock MbrdBytes' "create" holds, so a board
        // made meanwhile is never renamed over.
        File dest;
        synchronized (MbrdBoards.NAMES) {
            dest = new File(dir, MbrdNames.freeName(dir, safe));
            if (!tmp.renameTo(dest)) {
                //noinspection ResultOfMethodCallIgnored
                tmp.delete();
                throw new IOException("could not save " + dest.getName());
            }
        }
        return dest.getCanonicalFile();
    }

    /** A document's bytes in a temp file in `dir`, to be renamed or deleted. */
    static File copyIn(Context ctx, Uri uri, File dir, String name) throws IOException {
        // Hidden and ending in -tmp, so the folder's list never shows it.
        File tmp = new File(dir, "." + UUID.randomUUID() + ".mbrd-tmp");
        try (InputStream in = ctx.getContentResolver().openInputStream(uri); FileOutputStream out = new FileOutputStream(tmp)) {
            if (in == null) throw new IOException("could not read " + name);
            byte[] buf = new byte[1 << 16];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            // On the disk before the rename, as MbrdBytes' "end".
            out.getFD().sync();
        } catch (IOException e) {
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
            throw e;
        }
        return tmp;
    }

    /** A document the system picker found in this run's folder, as a path, so
     *  opening a board from Documents/mbrd/ does not make "(2)" of it. */
    @SuppressWarnings("deprecation")
    private static File directFile(Context ctx, Uri uri) {
        if (!MbrdRoot.isPublic() || !"com.android.externalstorage.documents".equals(uri.getAuthority())) return null;
        if (!DocumentsContract.isDocumentUri(ctx, uri)) return null;
        String id = DocumentsContract.getDocumentId(uri);
        if (id == null || !id.startsWith("primary:")) return null;
        try {
            File file = new File(Environment.getExternalStorageDirectory(), id.substring("primary:".length())).getCanonicalFile();
            File root = MbrdRoot.boards().getCanonicalFile();
            // Not one an earlier install made: only the picker's own URI reads it.
            return file.isFile() && file.canRead() && MbrdNames.isFolderBoard(root, file) ? file : null;
        } catch (IOException e) {
            return null;
        }
    }

    private static boolean isZip(Context ctx, Uri uri) {
        try (InputStream in = ctx.getContentResolver().openInputStream(uri)) {
            byte[] head = new byte[4];
            return in != null && in.read(head) == 4 && head[0] == 'P' && head[1] == 'K' && head[2] == 3 && head[3] == 4;
        } catch (IOException | SecurityException e) {
            return false;
        }
    }

    private static String displayName(Context ctx, Uri uri) {
        try (Cursor c = ctx.getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst() && !c.isNull(0)) return c.getString(0);
        } catch (Exception ignored) {
            // A provider that will not name the file still streams it.
        }
        String last = uri.getLastPathSegment();
        return last == null ? "file" : last;
    }

    // ---- Incoming (MbrdShell.deliver) -----------------------------------------

    private static final String BOARD_MIME = "application/vnd.mbrd+zip";

    /**
     * A file another app handed over, as the page will fetch it. A board (by its
     * name, its type, or the ZIP magic when the provider gives no extension) is
     * adopted into this run's folder and keeps its path, so Save writes back to
     * it. Anything else streams from its content URI and has no path.
     */
    static JSObject incoming(Context ctx, Uri uri, String intentType) throws IOException {
        String name = displayName(ctx, uri);
        String mime = ctx.getContentResolver().getType(uri);
        if (mime == null) mime = intentType == null ? "" : intentType;
        boolean board = name.toLowerCase(Locale.ROOT).endsWith(BOARD_EXT)
            || MbrdNames.isTransfer(name)
            || BOARD_MIME.equals(mime)
            || (MbrdNames.extension(name).isEmpty() && isZip(ctx, uri));
        if (board) {
            File file = adopt(ctx, uri);
            KNOWN.add(file.getPath());
            return described(file.getName(), file.getPath(), token(new Handed(file, null)));
        }
        return described(withExtension(name, mime), "", token(new Handed(null, uri)));
    }

    /** A board in this run's folder, by the name MbrdHome gave a row or a widget.
     *  Null when it has gone, or is no such board. */
    static JSObject folderBoard(String name) throws IOException {
        File dir = MbrdRoot.boards().getCanonicalFile();
        File file = new File(dir, name).getCanonicalFile();
        if (!MbrdNames.isFolderBoard(dir, file) || !file.isFile()) return null;
        return fileResult(file).getJSObject("file");
    }

    /** A photo just taken (MbrdChromeClient). No path: it is no board to save to. */
    static JSObject photo(File file) {
        return described(file.getName(), "", token(new Handed(file, null)));
    }

    /** import/drop.ts sorts a file by its extension, and a gallery can hand
     *  over a name with none. */
    private static String withExtension(String name, String mime) {
        if (!MbrdNames.extension(name).isEmpty()) return name;
        String ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime);
        return ext == null ? name : name + "." + ext;
    }

    // ---- Import ---------------------------------------------------------------

    @PluginMethod
    public void pickImport(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType("*/*")
            .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        startActivityForResult(call, intent, "importDone");
    }

    @ActivityCallback
    private void importDone(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getResultCode() == Activity.RESULT_OK ? result.getData() : null;
        List<Uri> uris = new ArrayList<>();
        if (data != null) {
            ClipData clip = data.getClipData();
            if (clip != null) for (int i = 0; i < clip.getItemCount(); i++) uris.add(clip.getItemAt(i).getUri());
            else if (data.getData() != null) uris.add(data.getData());
        }
        // Off the UI thread: each name is a query to the provider, which may be
        // slow or remote, and a share can hold 500 files.
        Context ctx = getContext();
        IO.execute(() -> {
            JSArray files = new JSArray();
            for (Uri uri : uris) {
                if (uri == null) continue;
                files.put(described(displayName(ctx, uri), "", token(new Handed(null, uri))));
            }
            JSObject r = new JSObject();
            r.put("files", files);
            call.resolve(r);
        });
    }

    // ---- Read and exists ------------------------------------------------------

    /** A shelf row's file, read back, or one of its earlier versions. */
    @PluginMethod
    public void read(PluginCall call) {
        try {
            String path = call.getString("path");
            if (path != null && READ_ONLY.contains(path)) {
                // Never into KNOWN: that is what checked() lets the byte channel
                // write, and a backup is never written. desktop/files.ts's read() too.
                File copy = new File(path);
                if (!copy.isFile()) throw new IOException(copy.getName() + " is not there any more");
                JSObject r = new JSObject();
                r.put("file", described(copy.getName(), copy.getPath(), token(new Handed(copy, null))));
                call.resolve(r);
                return;
            }
            File file = checked(path);
            if (!file.isFile()) throw new IOException(file.getName() + " is not there any more");
            call.resolve(fileResult(file));
        } catch (IOException e) {
            call.reject(e.getMessage());
        }
    }

    /**
     * A board's size, and a token for its last `length` bytes: the ZIP directory,
     * which the page reads the file's layout from (layoutFromTail() in
     * storage/zip.ts) without reading the pictures in front of it.
     */
    @PluginMethod
    public void tail(PluginCall call) {
        try {
            File file = checked(call.getString("path"));
            if (!file.isFile()) throw new IOException(file.getName() + " is not there any more");
            long size = file.length();
            Double asked = call.getDouble("length");
            long length = asked == null ? 0 : Math.max(0, Math.min(size, (long) Math.floor(asked)));
            JSObject r = new JSObject();
            r.put("size", size);
            r.put("token", token(new Handed(file, null, size - length)));
            call.resolve(r);
        } catch (IOException e) {
            call.reject(e.getMessage());
        }
    }

    /** The shelf's "Earlier versions": the rolling copies MbrdBackups keeps of
     *  one board, newest first. Desktop twin: versions() in desktop/files.ts. */
    @PluginMethod
    public void versions(PluginCall call) {
        try {
            File board = checked(call.getString("path"));
            File folder = MbrdBackups.folderFor(new File(MbrdBoards.folder(), MbrdBackups.DIR), board);
            File[] copies = folder.listFiles((d, n) -> n.endsWith(BOARD_EXT));
            JSArray list = new JSArray();
            if (copies != null) {
                java.util.Arrays.sort(copies, (a, b) -> Long.compare(b.lastModified(), a.lastModified()));
                for (File copy : copies) {
                    if (!copy.isFile()) continue;
                    String path = copy.getCanonicalPath();
                    READ_ONLY.add(path);
                    JSObject o = new JSObject();
                    o.put("name", copy.getName());
                    o.put("path", path);
                    o.put("at", copy.lastModified());
                    o.put("size", copy.length());
                    list.put(o);
                }
            }
            JSObject r = new JSObject();
            r.put("versions", list);
            call.resolve(r);
        } catch (IOException e) {
            call.reject(e.getMessage());
        }
    }

    /** Whether a shelf row's file is still there. A path this side never
     *  produced is not, as on the desktop. */
    @PluginMethod
    public void exists(PluginCall call) {
        boolean there;
        try {
            // canRead(): an earlier install's board is there and closed to this one.
            File file = checked(call.getString("path"));
            there = file.isFile() && file.canRead();
        } catch (IOException e) {
            there = false;
        }
        JSObject r = new JSObject();
        r.put("exists", there);
        call.resolve(r);
    }
}
