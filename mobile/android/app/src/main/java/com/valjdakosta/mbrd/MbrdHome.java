package com.valjdakosta.mbrd;

import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Rect;
import android.os.Build;
import androidx.core.content.pm.ShortcutInfoCompat;
import androidx.core.content.pm.ShortcutManagerCompat;
import androidx.core.graphics.drawable.IconCompat;
import com.getcapacitor.Logger;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/**
 * What the phone's own screens show of the boards: the app icon's rows (New
 * note, Take photo, Last board), a row per recent board in the share sheet, and
 * the widgets (MbrdWidget). All are drawn again once a board is written, and
 * while the app is in front only when it leaves.
 *
 * A row or a widget starts BoardActivity with ACTION, which any app can send, so
 * it says no more than which board in the boards folder and which of two things.
 */
final class MbrdHome {

    static final String ACTION = "com.valjdakosta.mbrd.action.HOME";
    /** "note" or "photo", or nothing to only open. */
    static final String DO = "do";
    /** A board's file name in the boards folder. */
    static final String BOARD = "board";
    /** What a widget shows. Left out of Android's backup: ids are this phone's. */
    static final String PREFS = "mbrd-home";
    private static final String OPEN = "open";

    private static final String TAG = "MbrdHome";
    /** A recent board's row is named by its file. */
    private static final String ROW = "board:";
    /** As in xml/share_targets.xml, which says a row with it takes a share. */
    private static final String CATEGORY = "com.valjdakosta.mbrd.category.BOARD";
    private static final int BOARDS_IN_SHARE = 4;
    /** The page draws them at most this big (storage/mbrd.ts), and a file can say anything. */
    private static final long MAX_PICTURE = 4L << 20;

    private static final ScheduledExecutorService LATER = Executors.newSingleThreadScheduledExecutor();
    private static ScheduledFuture<?> waiting;
    private static boolean inFront;

    private MbrdHome() {}

    // ---- when -----------------------------------------------------------------

    static synchronized void front(Context ctx, boolean on) {
        inFront = on;
        // The page writes the board as the app leaves, and changed() waits for that.
        if (!on) changed(ctx);
    }

    /** A board was written, renamed or binned. */
    static synchronized void changed(Context ctx) {
        if (inFront) return;
        if (waiting != null) waiting.cancel(false);
        waiting = LATER.schedule(() -> draw(ctx.getApplicationContext()), 1, TimeUnit.SECONDS);
    }

    /** Now, for another app icon: Android keeps the rows of one launcher entry. */
    static void redraw(Context ctx) {
        LATER.execute(() -> draw(ctx.getApplicationContext()));
    }

    private static void draw(Context ctx) {
        try {
            shortcuts(ctx);
        } catch (RuntimeException e) {
            // Refused while the phone is locked after a restart, and by some launchers.
            Logger.warn(TAG, "could not set the icon's rows: " + e.getMessage());
        }
        MbrdWidget.draw(ctx);
    }

    // ---- the boards -----------------------------------------------------------

    /** This run's folder, or the one the next run will have: a widget is drawn
     *  with no BoardActivity to have picked one. */
    static File folder(Context ctx) {
        if (MbrdRoot.picked()) return MbrdRoot.boards();
        return MbrdRoot.granted(ctx) ? MbrdRoot.publicBoards(ctx) :new File(ctx.getFilesDir(), "mbrd");
    }

    /** The board on screen, by file name: the last one, whatever was written since. */
    static void opened(Context ctx, String name) {
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(OPEN, name).apply();
    }

    /** The boards in the folder: the one opened last, then by when they were written. */
    static List<File> recent(Context ctx) {
        File dir = folder(ctx);
        File[] found = dir.listFiles(f -> f.isFile() && MbrdNames.isFolderBoard(dir, f));
        if (found == null) return Collections.emptyList();
        // Read once: a time that moves during the sort makes it throw.
        long[] at = new long[found.length];
        Integer[] order = new Integer[found.length];
        String open = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(OPEN, "");
        for (int i = 0; i < found.length; i++) {
            at[i] = found[i].getName().equals(open) ? Long.MAX_VALUE : found[i].lastModified();
            order[i] = i;
        }
        Arrays.sort(order, (a, b) -> Long.compare(at[b], at[a]));
        List<File> out = new ArrayList<>();
        for (int i : order) out.add(found[i]);
        return out;
    }

    /** Its file writes a space as "_" (fileNameFor() in storage/mbrd.ts). */
    static String title(File board) {
        return board.getName().replaceAll("(?i)\\.mbrd$", "").replace('_', ' ');
    }

    /** The board's own picture out of its file, at most `side` across, or null. */
    static Bitmap picture(File board, int side) {
        try (ZipFile zip = new ZipFile(board)) {
            for (String name : new String[] { "thumbnail.webp", "thumbnail.jpg" }) {
                ZipEntry entry = zip.getEntry(name);
                if (entry == null || entry.getSize() <= 0 || entry.getSize() > MAX_PICTURE) continue;
                byte[] bytes = new byte[(int) entry.getSize()];
                int at = 0;
                try (InputStream in = zip.getInputStream(entry)) {
                    int n;
                    while (at < bytes.length && (n = in.read(bytes, at, bytes.length - at)) > 0) at += n;
                }
                BitmapFactory.Options options = new BitmapFactory.Options();
                options.inJustDecodeBounds = true;
                BitmapFactory.decodeByteArray(bytes, 0, at, options);
                int big = Math.max(options.outWidth, options.outHeight);
                options.inJustDecodeBounds = false;
                options.inSampleSize = 1;
                while (big / options.inSampleSize > side) options.inSampleSize *= 2;
                return BitmapFactory.decodeByteArray(bytes, 0, at, options);
            }
        } catch (IOException | RuntimeException e) {
            // Being written this moment, or not a board after all.
            Logger.warn(TAG, "no picture in " + board.getName() + ": " + e.getMessage());
        }
        return null;
    }

    // ---- the rows -------------------------------------------------------------

    /** What starts the app on a board (a file name), a thing to do, or neither. */
    static Intent open(Context ctx, String board, String what) {
        Intent intent = new Intent(ACTION).setClass(ctx, BoardActivity.class);
        if (board != null) intent.putExtra(BOARD, board);
        if (what != null) intent.putExtra(DO, what);
        return intent;
    }

    /** The board a share was sent to in the share sheet, or null for the app itself. */
    static String sharedTo(Intent intent) {
        String id = intent.getStringExtra(ShortcutManagerCompat.EXTRA_SHORTCUT_ID);
        return id != null && id.startsWith(ROW) ? id.substring(ROW.length()) : null;
    }

    private static void shortcuts(Context ctx) {
        List<File> boards = recent(ctx);
        List<ShortcutInfoCompat.Builder> rows = new ArrayList<>();
        rows.add(row(ctx, "note", "New note", R.drawable.home_note, open(ctx, null, "note")));
        rows.add(row(ctx, "photo", "Take photo", R.drawable.home_photo, open(ctx, null, "photo")));
        rows.add(row(ctx, "last", "Last board", R.drawable.home_board, open(ctx, null, null)));
        // With one board, sharing to the app is sharing to it.
        if (Build.VERSION.SDK_INT >= 29 && boards.size() > 1) {
            int room = Math.min(BOARDS_IN_SHARE, ShortcutManagerCompat.getMaxShortcutCountPerActivity(ctx) - rows.size());
            List<File> shown = new ArrayList<>(boards.subList(0, Math.max(0, Math.min(room, boards.size()))));
            // A launcher shows four rows, and the third already opens the last board.
            if (shown.size() > 1) Collections.swap(shown, 0, 1);
            for (File board : shown) rows.add(boardRow(ctx, board));
        }
        List<ShortcutInfoCompat> all = new ArrayList<>();
        for (ShortcutInfoCompat.Builder row : rows) all.add(row.setRank(all.size()).setActivity(MbrdIcon.entry(ctx)).build());
        // All of them in one call, which also takes away the rows of boards that went.
        ShortcutManagerCompat.setDynamicShortcuts(ctx, all);
    }

    private static ShortcutInfoCompat.Builder row(Context ctx, String id, String label, int icon, Intent intent) {
        return new ShortcutInfoCompat.Builder(ctx, id)
            .setShortLabel(label)
            .setIcon(IconCompat.createWithResource(ctx, icon))
            .setIntent(intent);
    }

    private static ShortcutInfoCompat.Builder boardRow(Context ctx, File board) {
        Bitmap picture = picture(board, 512);
        return new ShortcutInfoCompat.Builder(ctx, ROW + board.getName())
            .setShortLabel(title(board))
            .setIcon(picture == null
                ? IconCompat.createWithResource(ctx, R.drawable.home_board)
                : IconCompat.createWithAdaptiveBitmap(square(picture, Math.round(108 * ctx.getResources().getDisplayMetrics().density))))
            .setIntent(open(ctx, board.getName(), null))
            .setCategories(Collections.singleton(CATEGORY))
            .setLongLived(true);
    }

    /** The middle of a picture, filling a square, on white: a board's picture can be see-through. */
    private static Bitmap square(Bitmap from, int side) {
        Bitmap out = Bitmap.createBitmap(side, side, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(out);
        canvas.drawColor(0xFFFFFFFF);
        int cut = Math.min(from.getWidth(), from.getHeight());
        int x = (from.getWidth() - cut) / 2, y = (from.getHeight() - cut) / 2;
        canvas.drawBitmap(from, new Rect(x, y, x + cut, y + cut), new Rect(0, 0, side, side), new Paint(Paint.FILTER_BITMAP_FLAG));
        return out;
    }
}
