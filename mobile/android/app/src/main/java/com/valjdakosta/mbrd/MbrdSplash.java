package com.valjdakosta.mbrd;

import android.app.Activity;
import android.view.View;
import android.view.animation.PathInterpolator;
import android.webkit.WebView;
import android.window.SplashScreenView;
import androidx.annotation.RequiresApi;

/**
 * Android's start screen turning into the page's boot cover (#splash). It stays
 * over the page until the page says where its word is (mobile/bridge/splash.ts),
 * moves its own word there, and fades. The page's pictures change ten a second,
 * so the swap reads as one more of them. UI thread only.
 */
@RequiresApi(31)
final class MbrdSplash {

    /** The word's width in dp (tools/gen-splash.mjs). Not a share of the icon
     *  view's: that is only the 192dp circle, and the picture runs past it. */
    private static final int WORD = 184;
    private static final long MOVE_MS = 400;
    private static final long FADE_MS = 150;
    /** For a page that never says. */
    private static final long GIVE_UP_MS = 4000;

    private final WebView web;
    private SplashScreenView view = null;
    /** What the page said: its word's centre below the page's own, and its width, in px. */
    private float[] word = null;

    MbrdSplash(Activity activity, WebView web) {
        this.web = web;
        activity.getSplashScreen().setOnExitAnimationListener(v -> {
            view = v;
            v.postDelayed(this::fade, GIVE_UP_MS);
            move();
        });
    }

    /** From the page, before or after Android hands the start screen over. */
    void pageReady(float below, float width) {
        word = new float[] { below, width };
        move();
    }

    private void move() {
        if (view == null || word == null) return;
        View icon = view.getIconView();
        // No width: the page's cover has gone already.
        if (icon == null || word[1] <= 0) {
            fade();
            return;
        }
        int[] from = new int[2];
        int[] page = new int[2];
        icon.getLocationInWindow(from);
        web.getLocationInWindow(page);
        float scale = word[1] / (WORD * icon.getResources().getDisplayMetrics().density);
        icon.animate()
            .translationXBy(page[0] + web.getWidth() / 2f - from[0] - icon.getWidth() / 2f)
            .translationYBy(page[1] + web.getHeight() / 2f + word[0] - from[1] - icon.getHeight() / 2f)
            .scaleX(scale)
            .scaleY(scale)
            .setDuration(MOVE_MS)
            .setInterpolator(new PathInterpolator(0.77f, 0f, 0.175f, 1f))
            // Not before the page has drawn its cover, or the fade shows a blank.
            .withEndAction(() -> web.postVisualStateCallback(0, new WebView.VisualStateCallback() {
                @Override
                public void onComplete(long id) {
                    fade();
                }
            }));
    }

    private void fade() {
        if (view == null) return;
        SplashScreenView v = view;
        view = null;
        v.animate().alpha(0f).setDuration(FADE_MS).withEndAction(v::remove);
    }
}
