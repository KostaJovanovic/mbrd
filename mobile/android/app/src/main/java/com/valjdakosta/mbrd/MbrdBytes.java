package com.valjdakosta.mbrd;

import android.content.Context;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.webkit.WebView;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import com.getcapacitor.Logger;
import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The byte channel, page to native (window.mbrdBytes): ArrayBuffers, or bounded
 * base64 chunks where the WebView lacks them, so bytes do not cross Capacitor's
 * JSON bridge. From FileAnalyser's AnrBytes.
 *
 * Protocol (the page half is transfer() in mobile/bridge/bytes.ts):
 *   {"op":"begin","target":"store","store":..,"key":..,"size":N}  a store value
 *   {"op":"begin","target":"file","path":..,"size":N}             a board, Save
 *   {"op":"begin","target":"append","path":..,"at":N,"size":N}    a Save's tail
 *   {"op":"begin","target":"create","suggested":..,"size":N}      a new board
 *   {"op":"begin","target":"stage","xfer":..,"size":N}            for a share
 *   {"op":"begin","target":"ff",..}                                group N
 *   ArrayBuffer | {"op":"chunk","b64":..}                         repeated
 *   {"op":"end"} | {"op":"abort"}
 * One JSON ack per message, in order; a create's "end" adds name and path. The
 * page waits for each. Only the app origin and dev server can post (MbrdShell).
 * Whole files go to a temp name and are renamed, so a cut transfer replaces
 * nothing; a cut tail is truncated off. MbrdStore and MbrdFiles check paths.
 */
final class MbrdBytes implements WebViewCompat.WebMessageListener {

    static final Pattern XFER = Pattern.compile("^[A-Za-z0-9-]{1,64}$");
    private static final String OK = "{\"ok\":true}";

    private final Context context;
    // One writer thread keeps message order and disk off the UI thread.
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());

    private OutputStream out;
    /** The file under `out` for a whole-file target, flushed to the disk at the end. */
    private FileOutputStream fos;
    /** What the bytes go into. */
    private File target;
    /** What `target` is renamed to at the end, or null to keep it where it is. */
    private File dest;
    /** A "create": the name `target` is renamed to the first free form of, at the end. */
    private String createAs;
    /** The board an "append" writes onto, instead of `target`, and its length before. */
    private RandomAccessFile tail;
    private long tailAt;
    private long expected;
    private long written;

    MbrdBytes(Context context) {
        this.context = context.getApplicationContext();
    }

    static File stageDir(Context context) {
        File dir = new File(context.getCacheDir(), "mbrd-stage");
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        return dir;
    }

    static File stagedFile(Context context, String xfer) {
        if (xfer == null || !XFER.matcher(xfer).matches()) return null;
        return new File(stageDir(context), xfer);
    }

    /** Leftovers from a run that died mid-transfer. */
    static void clearStage(Context context) {
        File[] old = stageDir(context).listFiles();
        if (old != null) for (File f : old) {
            //noinspection ResultOfMethodCallIgnored
            f.delete();
        }
    }

    @Override
    public void onPostMessage(
        WebView view,
        WebMessageCompat message,
        Uri sourceOrigin,
        boolean isMainFrame,
        JavaScriptReplyProxy reply
    ) {
        if (!isMainFrame) return;
        final byte[] bytes;
        final String text;
        if (message.getType() == WebMessageCompat.TYPE_ARRAY_BUFFER) {
            bytes = message.getArrayBuffer();
            text = null;
        } else {
            bytes = null;
            text = message.getData();
        }
        io.execute(() -> {
            String ack;
            try {
                ack = handle(text, bytes);
            } catch (Exception e) {
                reset();
                ack = error(e.getMessage());
            }
            final String result = ack;
            main.post(() -> reply.postMessage(result));
        });
    }

    /** One message, and the ack it gets. */
    private String handle(String text, byte[] bytes) throws IOException, JSONException {
        if (bytes != null) {
            write(bytes);
            return OK;
        }
        JSONObject m = new JSONObject(text == null ? "{}" : text);
        switch (m.optString("op")) {
            case "begin":
                reset();
                begin(m);
                return OK;
            case "chunk":
                write(Base64.decode(m.getString("b64"), Base64.DEFAULT));
                return OK;
            case "end":
                if (out == null) throw new IOException("no transfer open");
                if (fos != null) {
                    // Sync before rename (as desktop/atomic.mts): a power cut can
                    // keep the rename and lose the bytes.
                    out.flush();
                    fos.getFD().sync();
                    fos = null;
                }
                out.close();
                out = null;
                if (expected >= 0 && written != expected) {
                    throw new IOException("transfer was short: " + written + " of " + expected + " bytes");
                }
                if (tail != null) {
                    // Sync before the ack. A failed sync leaves `tail` set, so
                    // reset() cuts it back.
                    RandomAccessFile done = tail;
                    done.getFD().sync();
                    tail = null;
                    done.close();
                    MbrdHome.changed(context);
                    return OK;
                }
                if (createAs != null) {
                    // Named at the end, so a board that took the name meanwhile
                    // is not replaced.
                    File made;
                    synchronized (MbrdBoards.NAMES) {
                        made = MbrdBoards.freeFile(target.getParentFile(), createAs, null);
                        if (!target.renameTo(made)) throw new IOException("could not write " + made.getName());
                    }
                    target = null;
                    createAs = null;
                    MbrdHome.changed(context);
                    return MbrdBoards.ref(made).put("ok", true).toString();
                }
                if (dest != null && !target.renameTo(dest)) throw new IOException("could not write " + dest.getName());
                target = null;
                dest = null;
                MbrdHome.changed(context);
                return OK;
            case "abort":
                reset();
                return OK;
            default:
                throw new IOException("unknown message");
        }
    }

    private void begin(JSONObject m) throws IOException, JSONException {
        String kind = m.optString("target");
        File file;
        File last = null;
        switch (kind) {
            case "stage":
                file = stagedFile(context, m.optString("xfer"));
                break;
            case "store":
                // The temp suffix desktop/store.ts uses, which keys() skips.
                last = MbrdStore.fileFor(m.getString("store"), m.getString("key"));
                file = new File(last.getPath() + ".tmp");
                break;
            case "file":
                // The temp suffix desktop/files.ts's write() uses.
                last = MbrdFiles.checked(m.getString("path"));
                backup(last);
                file = new File(last.getPath() + ".mbrd-tmp");
                break;
            case "append": {
                File board = MbrdFiles.checked(m.getString("path"));
                backup(board);
                beginAppend(board, m.getLong("at"), m.optLong("size", -1));
                return;
            }
            case "create":
                // As create() in desktop/boards.ts; the folder list skips -tmp.
                createAs = MbrdNames.plainName(m.getString("suggested"));
                file = new File(MbrdBoards.folder(), createAs + ".mbrd-tmp");
                break;
            case "ff":
                // MbrdFfmpeg arrives with group N.
                throw new IOException("the ff target is not wired yet");
            default:
                file = null;
        }
        if (file == null) throw new IOException("no such target");
        expected = m.optLong("size", -1);
        written = 0;
        target = file;
        dest = last;
        fos = new FileOutputStream(file);
        out = new BufferedOutputStream(fos, 1 << 20);
    }

    /** A backup before the save (MbrdBackups). Never stops the save. */
    private static void backup(File board) {
        try {
            MbrdBackups.keep(board, new File(MbrdBoards.folder(), MbrdBackups.DIR), System.currentTimeMillis());
        } catch (IOException | RuntimeException e) {
            Logger.warn("MbrdBytes", "could not keep a backup of " + board.getName() + ": " + e.getMessage());
        }
    }

    /**
     * As append() in desktop/files.ts: only onto a file exactly `at` long, else
     * the page writes it whole. Unbuffered: a stream over the descriptor would
     * close it before reset() could cut a failed tail.
     */
    private void beginAppend(File board, long at, long size) throws IOException {
        if (at < 0 || !board.isFile()) throw new IOException(board.getName() + " is not there any more");
        RandomAccessFile raf = new RandomAccessFile(board, "rw");
        try {
            if (raf.length() != at) throw new IOException("the file changed on disk since it was last written");
            raf.seek(at);
        } catch (IOException e) {
            raf.close();
            throw e;
        }
        tail = raf;
        tailAt = at;
        expected = size;
        written = 0;
        out = new OutputStream() {
            @Override
            public void write(int b) throws IOException {
                raf.write(b);
            }

            @Override
            public void write(byte[] b, int off, int len) throws IOException {
                raf.write(b, off, len);
            }
        };
    }

    private void write(byte[] data) throws IOException {
        if (out == null) throw new IOException("no transfer open");
        if (expected >= 0 && written + data.length > expected) throw new IOException("more bytes than announced");
        out.write(data);
        written += data.length;
    }

    /** Closes what is open and removes partial files. */
    private void reset() {
        if (out != null) {
            try {
                out.close();
            } catch (IOException ignored) {}
            out = null;
        }
        fos = null;
        if (target != null) {
            //noinspection ResultOfMethodCallIgnored
            target.delete();
        }
        if (tail != null) {
            // The last whole save stays standing.
            try {
                tail.setLength(tailAt);
            } catch (IOException ignored) {}
            try {
                tail.close();
            } catch (IOException ignored) {}
            tail = null;
        }
        target = null;
        dest = null;
        createAs = null;
    }

    private static String error(String message) {
        try {
            return new JSONObject().put("ok", false).put("error", message == null ? "failed" : message).toString();
        } catch (JSONException e) {
            return "{\"ok\":false}";
        }
    }
}
