package com.valjdakosta.mbrd;

import android.app.Activity;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.PorterDuff;
import android.os.SystemClock;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.widget.FrameLayout;

/**
 * Keeps the screen at its top rate between one touch and the next. A screen that
 * varies its rate drops to 24 Hz about a second after the last new picture, and
 * takes some 200 ms to climb again: on a Galaxy S22+ the first four frames of
 * every gesture came at 40, 50, 40 and 80 ms. A rate asked for on the window
 * does not stop that, only new pictures do. So for a while after each touch one
 * clear pixel is drawn afresh a few times a second, in a surface of its own, and
 * the page is not drawn for it. Then the screen may rest.
 */
final class MbrdAwake implements SurfaceHolder.Callback, Runnable {

    /** How long after a touch the next one still starts at the top rate. */
    private static final long HOLD_MS = 10_000;
    /** At 200 the S22+ stayed at 120 Hz, and at 400 not always. */
    private static final long BEAT_MS = 200;

    private final SurfaceView view;
    private long until;
    private boolean ready;
    private boolean beating;

    MbrdAwake(Activity activity) {
        view = new SurfaceView(activity);
        view.setZOrderOnTop(true);
        view.getHolder().setFormat(PixelFormat.TRANSLUCENT);
        view.getHolder().addCallback(this);
        activity.addContentView(view, new FrameLayout.LayoutParams(1, 1));
    }

    void touched() {
        until = SystemClock.uptimeMillis() + HOLD_MS;
        if (beating || !ready) return;
        beating = true;
        view.postDelayed(this, BEAT_MS);
    }

    @Override
    public void run() {
        beating = ready && SystemClock.uptimeMillis() < until;
        if (!beating) return;
        Canvas canvas = view.getHolder().lockCanvas();
        if (canvas != null) {
            canvas.drawColor(Color.TRANSPARENT, PorterDuff.Mode.CLEAR);
            view.getHolder().unlockCanvasAndPost(canvas);
        }
        view.postDelayed(this, BEAT_MS);
    }

    @Override
    public void surfaceCreated(SurfaceHolder holder) {
        ready = true;
    }

    @Override
    public void surfaceChanged(SurfaceHolder holder, int format, int width, int height) {}

    /** The app is out of sight. */
    @Override
    public void surfaceDestroyed(SurfaceHolder holder) {
        ready = false;
    }
}
