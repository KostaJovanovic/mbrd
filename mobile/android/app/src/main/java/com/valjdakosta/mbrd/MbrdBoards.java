package com.valjdakosta.mbrd;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Environment;
import android.provider.DocumentsContract;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Logger;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * The boards folder, MbrdRoot.boards(). Desktop twin: desktop/boards.ts, same
 * calls and naming. MbrdBytes (target "create") names new boards with
 * freeFile(). Android has no bin for such files, so the bin is .trash/ here,
 * beside MbrdBackups' .autosave/.
 */
@CapacitorPlugin(name = "MbrdBoards")
public class MbrdBoards extends Plugin {

    private static final String TAG = "MbrdBoards";
    private static final String BIN = ".trash";
    private static final long BIN_DAYS = 30;

    /** Held while a name is chosen and taken, so two boards never get one name. */
    static final Object NAMES = new Object();

    @Override
    public void load() {
        // Off the main thread: the root may be waiting for the store to move.
        new Thread(MbrdBoards::sweepBin, "mbrd-bin-sweep").start();
    }

    /** This run's folder, canonical, made if it is missing. */
    static File folder() throws IOException {
        File dir = MbrdRoot.boards().getCanonicalFile();
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("could not make " + dir);
        return dir;
    }

    /** Phone storage matches names without case, as Windows does. */
    private static boolean same(File a, File b) {
        return a.getPath().equalsIgnoreCase(b.getPath());
    }

    /** The first free file for `name` in `dir`. `self`, a board being renamed,
     *  does not count as taking its own name. */
    static File freeFile(File dir, String name, File self) throws IOException {
        for (int n = 1; n <= 999; n++) {
            File f = new File(dir, MbrdNames.nthName(name, n));
            if ((self != null && same(f, self)) || !f.exists()) return f;
        }
        throw new IOException("the boards folder has too many boards with that name");
    }

    static JSObject ref(File file) {
        JSObject o = new JSObject();
        o.put("name", file.getName());
        o.put("path", file.getPath());
        return o;
    }

    /** A write's temp file older than this was left by a process that died
     *  mid-write: no live write takes an hour. As STALE_TMP_MS in desktop/atomic.mts. */
    private static final long STALE_TMP_MS = 60 * 60 * 1000L;

    /** The folder and its boards. Hidden files and a write's temp file are not
     *  boards; a stale temp file is deleted here, since nothing else ever sees it. */
    @PluginMethod
    public void list(PluginCall call) {
        try {
            File dir = folder();
            JSArray files = new JSArray();
            File[] entries = dir.listFiles();
            if (entries != null) for (File f : entries) {
                String name = f.getName();
                if (name.endsWith(".mbrd-tmp") && f.isFile()) {
                    //noinspection ResultOfMethodCallIgnored
                    if (System.currentTimeMillis() - f.lastModified() > STALE_TMP_MS) f.delete();
                    continue;
                }
                if (!f.isFile() || name.startsWith(".") || !name.toLowerCase(Locale.ROOT).endsWith(".mbrd")) continue;
                JSObject o = ref(f);
                o.put("at", f.lastModified());
                o.put("size", f.length());
                files.put(o);
            }
            JSObject r = new JSObject();
            r.put("folder", dir.getPath());
            r.put("files", files);
            r.put("blind", MbrdRoot.blind());
            call.resolve(r);
        } catch (IOException e) {
            call.reject(e.getMessage());
        }
    }

    /** Rename a board in the folder. A file elsewhere keeps its name, and the
     *  answer is empty, which the page reads as null. */
    @PluginMethod
    public void rename(PluginCall call) {
        try {
            File from = MbrdFiles.checked(call.getString("path"));
            File dir = folder();
            if (!dir.equals(from.getParentFile())) {
                call.resolve();
                return;
            }
            File to;
            synchronized (NAMES) {
                to = freeFile(dir, MbrdNames.plainName(call.getString("suggested")), from);
                // Unchanged only when spelled alike: "trip" to "Trip" names the
                // same file here, and is still a rename, as on the desktop.
                if (to.getName().equals(from.getName())) to = from;
                else if (!from.renameTo(to)) throw new IOException("could not rename " + from.getName());
                else {
                    moveBackups(from, to, dir);
                    MbrdWidget.renamed(getContext(), from.getName(), to.getName());
                    MbrdHome.changed(getContext());
                }
            }
            call.resolve(ref(to));
        } catch (IOException e) {
            call.reject(e.getMessage());
        }
    }

    /** The renamed board's earlier versions. A failure never fails the rename, which is done. */
    private static void moveBackups(File from, File to, File dir) {
        try {
            MbrdBackups.move(from, to, new File(dir, MbrdBackups.DIR), System.currentTimeMillis());
        } catch (IOException | RuntimeException e) {
            Logger.warn(TAG, "could not move the backups of " + from.getName() + ": " + e.getMessage());
        }
    }

    /** Move a board in the folder to the bin, where it stays BIN_DAYS days. */
    @PluginMethod
    public void trash(PluginCall call) {
        try {
            File file = MbrdFiles.checked(call.getString("path"));
            File dir = folder();
            if (!dir.equals(file.getParentFile())) throw new IOException("only a board in the boards folder goes to the bin from here");
            File bin = new File(dir, BIN);
            if (!bin.isDirectory() && !bin.mkdirs()) throw new IOException("could not make the bin");
            synchronized (NAMES) {
                // A rename keeps the time of the last write, so the bin counts
                // from the time in the name (MbrdNames.binnedAt).
                File to = new File(bin, MbrdNames.freeName(bin, MbrdNames.binName(System.currentTimeMillis(), file.getName())));
                if (!file.renameTo(to)) throw new IOException("could not move " + file.getName() + " to the bin");
            }
            MbrdHome.changed(getContext());
            call.resolve();
        } catch (IOException e) {
            call.reject(e.getMessage());
        }
    }

    /** Open the folder in Files. Only Documents/mbrd can be: the app's own
     *  folder is closed to every other app. */
    @PluginMethod
    public void reveal(PluginCall call) {
        if (!MbrdRoot.isPublic()) {
            call.reject("the boards are in the app's own folder, which no file manager can open");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_VIEW)
            .setDataAndType(DocumentsContract.buildDocumentUri(STORAGE, folderId()), DocumentsContract.Document.MIME_TYPE_DIR)
            // No read grant: this app has none on that address to give, and
            // Android throws SecurityException at one that tries. Files needs none.
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getActivity().startActivity(intent);
            call.resolve();
        } catch (ActivityNotFoundException | SecurityException e) {
            call.reject("no file manager on this phone opens a folder");
        }
    }

    // ---- boards this install did not make --------------------------------------

    private static final String STORAGE = "com.android.externalstorage.documents";

    /** The public folder, as Android's file provider names it. */
    private static String folderId() {
        return "primary:" + Environment.DIRECTORY_DOCUMENTS + "/" + MbrdRoot.boards().getName();
    }

    /** Android 11 and later hide boards from before a reinstall, or from a PC,
     *  until the person picks their folder. Resolves { found, failed }, or {}
     *  when nothing was picked. */
    @PluginMethod
    public void find(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
            .putExtra(DocumentsContract.EXTRA_INITIAL_URI, DocumentsContract.buildDocumentUri(STORAGE, folderId()));
        try {
            startActivityForResult(call, intent, "findDone");
        } catch (ActivityNotFoundException e) {
            call.reject("this phone has no folder picker");
        }
    }

    @ActivityCallback
    private void findDone(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri tree = result.getResultCode() == Activity.RESULT_OK && result.getData() != null ? result.getData().getData() : null;
        if (tree == null) {
            call.resolve();
            return;
        }
        Context ctx = getContext();
        new Thread(() -> {
            try {
                call.resolve(bringBack(ctx, tree));
                MbrdHome.changed(ctx);
            } catch (IOException | RuntimeException e) {
                call.reject(e.getMessage());
            }
        }, "mbrd-find").start();
    }

    private static JSObject bringBack(Context ctx, Uri tree) throws IOException {
        String root = DocumentsContract.getTreeDocumentId(tree);
        boolean ours = STORAGE.equals(tree.getAuthority()) && folderId().equals(root);
        File dir = folder();
        List<Object[]> boards = new ArrayList<>();
        String[] columns = {
            DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_LAST_MODIFIED, DocumentsContract.Document.COLUMN_SIZE,
        };
        try (Cursor c = ctx.getContentResolver().query(
            DocumentsContract.buildChildDocumentsUriUsingTree(tree, root), columns, null, null, null)) {
            if (c == null) throw new IOException("could not read that folder");
            while (c.moveToNext()) {
                String name = c.getString(1);
                if (name == null || !MbrdNames.isFolderBoard(dir, new File(dir, name))) continue;
                // One of this install's is on the list already.
                if (ours && new File(dir, name).canRead()) continue;
                boards.add(new Object[] { DocumentsContract.buildDocumentUriUsingTree(tree, c.getString(0)), name, c.getLong(2), c.getLong(3) });
            }
        }
        int found = 0;
        for (Object[] b : boards) {
            try {
                if (ours) takeOver(ctx, (Uri) b[0], new File(dir, (String) b[1]), (long) b[2], (long) b[3]);
                else MbrdFiles.adopt(ctx, (Uri) b[0]);
                found++;
            } catch (IOException | RuntimeException e) {
                Logger.warn(TAG, "could not bring back " + b[1] + ": " + e.getMessage());
            }
        }
        JSObject r = new JSObject();
        r.put("found", found);
        r.put("failed", boards.size() - found);
        return r;
    }

    /** Makes a board in the folder this install's own: a copy of it takes its
     *  name. The old file is only renamed until the copy has landed, so a run
     *  that dies midway leaves it there, to be found again. */
    private static void takeOver(Context ctx, Uri old, File board, long at, long size) throws IOException {
        ContentResolver files = ctx.getContentResolver();
        File copy = MbrdFiles.copyIn(ctx, old, board.getParentFile(), board.getName());
        try {
            if (copy.length() != size) throw new IOException("the copy came out short");
            Uri aside;
            synchronized (NAMES) {
                aside = DocumentsContract.renameDocument(files, old, "old " + board.getName());
                if (aside == null) throw new IOException("the old file could not be renamed");
                if (!copy.renameTo(board)) {
                    DocumentsContract.renameDocument(files, aside, board.getName());
                    throw new IOException("the copy could not take its name");
                }
            }
            // The time the board list sorts by.
            //noinspection ResultOfMethodCallIgnored
            board.setLastModified(at);
            try {
                DocumentsContract.deleteDocument(files, aside);
            } catch (IOException | RuntimeException e) {
                Logger.warn(TAG, "the old copy of " + board.getName() + " stays: " + e.getMessage());
            }
        } finally {
            //noinspection ResultOfMethodCallIgnored
            copy.delete();
        }
    }

    /** What has been in the bin for longer than BIN_DAYS goes for good. */
    private static void sweepBin() {
        try {
            File[] old = new File(folder(), BIN).listFiles();
            long cutoff = System.currentTimeMillis() - BIN_DAYS * 24 * 60 * 60 * 1000;
            if (old != null) for (File f : old) {
                if (MbrdNames.binnedAt(f.getName(), f.lastModified()) >= cutoff) continue;
                MbrdRoot.deleteTree(f);
                Logger.info(TAG, "emptied from the bin: " + f.getName());
            }
        } catch (IOException | RuntimeException e) {
            Logger.warn(TAG, "could not sweep the bin: " + e.getMessage());
        }
    }
}
