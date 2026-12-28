package com.valjdakosta.mbrd;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.view.View;
import android.widget.RemoteViews;
import com.getcapacitor.Logger;
import java.io.File;
import java.util.List;

/**
 * The home screen widget: one board's picture, and a tap opens the board. Which
 * board is MbrdWidgetPick's to ask, kept by widget id as its file name, or as ""
 * for whichever was written last. Drawn by MbrdHome when a board changes.
 */
public class MbrdWidget extends AppWidgetProvider {

    /** Across, in pixels. Android refuses a widget whose pictures pass about a
     *  screen and a half. */
    private static final int SIDE = 800;

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(MbrdHome.PREFS, Context.MODE_PRIVATE);
    }

    private static String key(int id) {
        return "widget-" + id;
    }

    static void choose(Context ctx, int id, String board) {
        prefs(ctx).edit().putString(key(id), board).apply();
        MbrdHome.redraw(ctx);
    }

    /** A widget follows its board to the new name. */
    static void renamed(Context ctx, String from, String to) {
        SharedPreferences prefs = prefs(ctx);
        SharedPreferences.Editor edit = prefs.edit();
        for (int id : ids(ctx)) if (from.equals(prefs.getString(key(id), ""))) edit.putString(key(id), to);
        edit.apply();
    }

    private static int[] ids(Context ctx) {
        AppWidgetManager manager = AppWidgetManager.getInstance(ctx);
        return manager == null ? new int[0] : manager.getAppWidgetIds(new ComponentName(ctx, MbrdWidget.class));
    }

    @Override
    public void onUpdate(Context ctx, AppWidgetManager manager, int[] ids) {
        // Reading a board's file is not for the main thread.
        PendingResult done = goAsync();
        new Thread(() -> {
            try {
                draw(ctx);
            } finally {
                done.finish();
            }
        }, "mbrd-widget").start();
    }

    @Override
    public void onDeleted(Context ctx, int[] ids) {
        SharedPreferences.Editor edit = prefs(ctx).edit();
        for (int id : ids) edit.remove(key(id));
        edit.apply();
    }

    static void draw(Context ctx) {
        int[] ids = ids(ctx);
        if (ids.length == 0) return;
        List<File> boards = MbrdHome.recent(ctx);
        AppWidgetManager manager = AppWidgetManager.getInstance(ctx);
        for (int id : ids) {
            try {
                manager.updateAppWidget(id, view(ctx, id, boards));
            } catch (RuntimeException e) {
                Logger.warn("MbrdWidget", "could not draw a widget: " + e.getMessage());
            }
        }
    }

    private static RemoteViews view(Context ctx, int id, List<File> boards) {
        String chosen = prefs(ctx).getString(key(id), "");
        File board = null;
        if (chosen.isEmpty()) board = boards.isEmpty() ? null : boards.get(0);
        else for (File b : boards) if (b.getName().equals(chosen)) board = b;

        RemoteViews view = new RemoteViews(ctx.getPackageName(), R.layout.board_widget);
        Bitmap picture = board == null ? null : MbrdHome.picture(board, SIDE);
        String title = board != null ? MbrdHome.title(board) : chosen.isEmpty() ? "No board yet" : "This board is gone";
        view.setViewVisibility(R.id.widget_picture, picture == null ? View.GONE : View.VISIBLE);
        view.setViewVisibility(R.id.widget_title, picture == null ? View.VISIBLE : View.GONE);
        if (picture != null) view.setImageViewBitmap(R.id.widget_picture, picture);
        view.setTextViewText(R.id.widget_title, title);
        view.setContentDescription(android.R.id.background, title);
        // The id as the request code: two widgets' intents differ only in their extras.
        view.setOnClickPendingIntent(android.R.id.background, PendingIntent.getActivity(ctx, id,
            MbrdHome.open(ctx, board == null ? null : board.getName(), null),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        return view;
    }
}
