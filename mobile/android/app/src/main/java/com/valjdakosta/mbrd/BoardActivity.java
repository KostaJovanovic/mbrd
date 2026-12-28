package com.valjdakosta.mbrd;

import android.Manifest;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.util.TypedValue;
import android.view.Display;
import android.view.Gravity;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import androidx.activity.OnBackPressedCallback;
import androidx.core.app.ActivityCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.webkit.WebViewCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.PluginHandle;

/**
 * Not to be renamed back: .MainActivity is the default icon's alias (MbrdIcon).
 *
 * The one activity: Capacitor's BridgeActivity with the shell's plugins, the
 * insets, bar colour, landscape full screen, Back, "Open with" and the storage
 * grant. Without the grant it shows an explanation and builds no bridge (which
 * cannot wait: Android refuses its launchers once the activity has started);
 * the answer recreates the activity.
 */
public class BoardActivity extends BridgeActivity {

    private static final int ASK_STORAGE = 7001;
    /** Saved state: the intent it was started with has been acted on. */
    private static final String TAKEN = "mbrd.intent.taken";
    // manifest.json's paper and the app's ink.
    private static final int PAPER = 0xFFF7F7F7;
    private static final int INK = 0xFF1C1C1C;

    /** "Not now", for the rest of this process. The next launch asks again. */
    private static boolean notNow = false;
    /** True while Android's All files access page is open. */
    private boolean inSettings = false;
    /** Whether the bars are hidden; null until first set. Calling hide/show on
     *  every configuration change makes them flicker. */
    private Boolean fullscreen = null;
    /** Whether the board on screen is dark; null until the page says. */
    private Boolean boardDark = null;
    /** Null before Android 12, whose start screen cannot be held, and on the
     *  storage screen, which has no word to move to. */
    private MbrdSplash splash = null;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Before super.onCreate(): the bridge is built there, and a plugin
        // registered afterwards is never loaded.
        registerPlugin(MbrdShell.class);
        registerPlugin(MbrdStore.class);
        registerPlugin(MbrdFiles.class);
        registerPlugin(MbrdBoards.class);
        registerPlugin(MbrdAuth.class);
        registerPlugin(MbrdBench.class);
        // Android starts an app it ended with the intent it first had: a second
        // "Take photo" as the first photo comes back, or a share landing twice.
        if (savedInstanceState != null && savedInstanceState.getBoolean(TAKEN)) setIntent(new Intent(Intent.ACTION_MAIN));
        super.onCreate(savedInstanceState);
        if (Build.VERSION.SDK_INT >= 31 && bridge != null) splash = new MbrdSplash(this, bridge.getWebView());
        setUpInsets();
        applyFullscreen(getResources().getConfiguration(), true);
        setUpBack();
        askForTopRate();
        // Returns at once, and does nothing unless the build has an update feed.
        // Not while the storage screen is up: its answer recreates the activity.
        if (bridge != null) MbrdUpdate.maybeCheck(this);
    }

    /** BridgeActivity.onCreate() calls this to build the bridge. */
    @Override
    protected void load() {
        boolean granted = MbrdRoot.granted(this);
        if (!granted && !notNow) {
            explain();
            return;
        }
        MbrdRoot.use(this, granted);
        super.load();
    }

    /** BridgeActivity drops a result that comes while there is no bridge: a photo,
     *  when Android ended the app behind the camera and the storage screen is up.
     *  The registry keeps it for the bridge the answer builds. */
    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (bridge != null) super.onActivityResult(requestCode, resultCode, data);
        else getActivityResultRegistry().dispatchResult(requestCode, resultCode, data);
    }

    /** Also runs for the launch intent: BridgeActivity.load() calls it once. */
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        MbrdShell shell = shell();
        if (shell == null) {
            // The storage screen is up. Keep the intent for the bridge the
            // answer builds, which reads it in load().
            setIntent(intent);
            return;
        }
        // Swap the handled intent out, so a restore does not open it twice.
        if (shell.deliver(intent)) setIntent(new Intent(Intent.ACTION_MAIN));
    }

    @Override
    public void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        // The storage screen has no bridge, and still owes its intent to one.
        outState.putBoolean(TAKEN, bridge != null);
    }

    /** From MbrdShell: the page's boot cover can be drawn, and where its word is. */
    void pageReady(float below, float width) {
        if (Build.VERSION.SDK_INT >= 31 && splash != null) splash.pageReady(below, width);
    }

    private MbrdShell shell() {
        if (bridge == null) return null;
        PluginHandle handle = bridge.getPlugin("MbrdShell");
        return handle == null ? null : (MbrdShell) handle.getInstance();
    }

    @Override
    public void onResume() {
        super.onResume();
        // Coming back from another app can bring the bars back, so this one
        // applies the decision even when it has not changed.
        applyFullscreen(getResources().getConfiguration(), true);
        if (inSettings && bridge == null) {
            inSettings = false;
            // Back from Android's page. Without the grant the screen stays, and
            // Not now is still there.
            if (MbrdRoot.granted(this)) recreate();
        }
    }

    /** The manifest handles orientation changes itself (configChanges), so the
     *  activity lives on and a turn of the phone lands here. */
    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        // uiMode is in configChanges, so the phone going dark lands here too.
        applyBars(newConfig);
        applyFullscreen(newConfig, false);
        // The storage screen is drawn for one scheme and one width: draw it again.
        if (bridge == null) explain();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        // BridgeActivity drops every result while there is no bridge, so this
        // one is taken first.
        if (requestCode == ASK_STORAGE && bridge == null) {
            if (MbrdRoot.granted(this)) recreate();
            return;
        }
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
    }

    // ---- insets and the bar colour -------------------------------------------

    /** The first WebView whose env(safe-area-inset-*) is right for the bars
     *  (Chromium 40699457), as Capacitor's SystemBars has it. */
    private static final int WEBVIEW_SAFE_AREA = 140;

    /** Whether the page draws under the bars and keeps clear of them itself. */
    private boolean pageUnderBars() {
        if (bridge == null) return false;
        PackageInfo web = WebViewCompat.getCurrentWebViewPackage(this);
        if (web == null || web.versionName == null) return false;
        try {
            return Integer.parseInt(web.versionName.split("\\.")[0]) >= WEBVIEW_SAFE_AREA;
        } catch (NumberFormatException e) {
            return false;
        }
    }

    /** The page runs under the clock and the gesture bar, and its CSS keeps the
     *  buttons clear of them. On an older WebView, and on the storage screen, the
     *  content is padded instead. The keyboard always pads. capacitor.config.json
     *  turns Capacitor's own inset handling off (SystemBars). */
    private void setUpInsets() {
        Window window = getWindow();
        WindowCompat.setDecorFitsSystemWindows(window, false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            // Draw beside the camera in landscape too, not a black strip.
            WindowManager.LayoutParams lp = window.getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            window.setAttributes(lp);
        }
        if (Build.VERSION.SDK_INT < 35) {
            // Android 15 and later draw transparent bars themselves.
            window.setStatusBarColor(Color.TRANSPARENT);
            window.setNavigationBarColor(Color.TRANSPARENT);
        }
        applyBars(getResources().getConfiguration());

        View decor = window.getDecorView();
        boolean under = pageUnderBars();
        ViewCompat.setOnApplyWindowInsetsListener(decor, (v, insets) -> {
            int bars = WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout();
            Insets sys = insets.getInsets(bars);
            Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
            boolean keyboard = insets.isVisible(WindowInsetsCompat.Type.ime());
            // The content, not the decor: Android puts its start screen in the
            // decor, and padding there would shrink it and move its word.
            View content = findViewById(android.R.id.content);
            int foot = keyboard ? Math.max(ime.bottom, sys.bottom) : sys.bottom;
            if (under) content.setPadding(0, 0, 0, keyboard ? foot : 0);
            else content.setPadding(sys.left, sys.top, sys.right, foot);
            // What the page still has to keep clear of. Above the keyboard there
            // is no gesture bar.
            Insets left = under ? Insets.of(sys.left, sys.top, sys.right, keyboard ? 0 : sys.bottom) : Insets.NONE;
            // Not WindowInsetsCompat.CONSUMED: Capacitor's SystemBars notes that
            // it breaks the WebView's own inset recalculation (Chromium 461332423).
            return new WindowInsetsCompat.Builder(insets).setInsets(bars, left).build();
        });
    }

    /** Landscape is full screen: the bars hide, and a swipe from the edge shows
     *  them for a moment. Portrait keeps them. Only a change of decision calls
     *  hide or show, unless `force` (a resume, where another app may have
     *  brought the bars back). */
    private void applyFullscreen(Configuration config, boolean force) {
        boolean want = config.orientation == Configuration.ORIENTATION_LANDSCAPE;
        if (!force && fullscreen != null && fullscreen == want) return;
        fullscreen = want;
        Window window = getWindow();
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
        if (want) {
            controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            controller.hide(WindowInsetsCompat.Type.systemBars());
        } else {
            controller.show(WindowInsetsCompat.Type.systemBars());
        }
    }

    /** From MbrdShell: the board is dark or light, which only changes with the board. */
    void boardDark(boolean dark) {
        if (boardDark != null && boardDark == dark) return;
        boardDark = dark;
        applyBars(getResources().getConfiguration());
    }

    /** The clock and the gesture bar, dark or light: by the board where it is
     *  drawn under them, by the phone where they have bands of their own. Those
     *  show the window background, black or white. Not the page's colour (the
     *  flood of bridge calls made the bars flicker), and not the decor view's
     *  background (a rotation resets it). */
    private void applyBars(Configuration config) {
        boolean dark = (config.uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        if (boardDark != null && pageUnderBars()) dark = boardDark;
        Window window = getWindow();
        // While the storage screen is up the bands take its sheet, so it is one piece.
        int bg = bridge == null ? (dark ? Palette.DARK : Palette.LIGHT).paper : (dark ? Color.BLACK : Color.WHITE);
        window.setBackgroundDrawable(new ColorDrawable(bg));
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
        controller.setAppearanceLightStatusBars(!dark);
        controller.setAppearanceLightNavigationBars(!dark);
    }

    // ---- refresh rate ---------------------------------------------------------

    /** Ask for the screen's top rate: Android 15+ runs the WebView at 60-90 Hz on
     *  a 120 Hz screen. Ask on the window (a rate set on the view never reaches
     *  SurfaceFlinger), and set both fields: the S22 lowers the rate otherwise. */
    private void askForTopRate() {
        if (bridge == null) return;
        Display display = getWindowManager().getDefaultDisplay();
        Display.Mode now = display.getMode();
        Display.Mode top = now;
        for (Display.Mode m : display.getSupportedModes()) {
            if (m.getPhysicalWidth() == now.getPhysicalWidth() && m.getPhysicalHeight() == now.getPhysicalHeight()
                && m.getRefreshRate() > top.getRefreshRate()) top = m;
        }
        if (top.getRefreshRate() <= 61f) return;
        WindowManager.LayoutParams lp = getWindow().getAttributes();
        lp.preferredDisplayModeId = top.getModeId();
        lp.preferredRefreshRate = top.getRefreshRate();
        getWindow().setAttributes(lp);
    }

    // ---- Back -----------------------------------------------------------------

    /** The page decides first (window.__mbrdBack, mobile/bridge/lifecycle.ts):
     *  it closes its top layer. With nothing left open the app goes to the
     *  background, and does not finish, so the board is still there. */
    private void setUpBack() {
        getOnBackPressedDispatcher().addCallback(
            this,
            new OnBackPressedCallback(true) {
                @Override
                public void handleOnBackPressed() {
                    if (bridge == null || bridge.getWebView() == null) {
                        moveTaskToBack(true);
                        return;
                    }
                    bridge
                        .getWebView()
                        .evaluateJavascript(
                            "(function(){try{return window.__mbrdBack?window.__mbrdBack():'exit'}catch(e){return 'exit'}})()",
                            value -> {
                                if (value == null || !value.contains("handled")) moveTaskToBack(true);
                            }
                        );
                }
            }
        );
    }

    // ---- the storage screen ---------------------------------------------------

    private void allow() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            inSettings = true;
            try {
                startActivity(new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:" + getPackageName())));
            } catch (ActivityNotFoundException e) {
                try {
                    // Some makers leave out the per-app page. This one lists every app.
                    startActivity(new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION));
                } catch (ActivityNotFoundException e2) {
                    inSettings = false;
                    notNow = true;
                    recreate();
                }
            }
        } else {
            ActivityCompat.requestPermissions(this, new String[] { Manifest.permission.WRITE_EXTERNAL_STORAGE }, ASK_STORAGE);
        }
    }

    /** The explanation screen, in the app's palette (tokens.css). No WebView yet,
     *  so system faces stand in for the woff2 ones. */
    private void explain() {
        boolean dark = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        Palette p = dark ? Palette.DARK : Palette.LIGHT;

        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);

        LinearLayout page = new LinearLayout(this);
        page.setOrientation(LinearLayout.VERTICAL);
        page.setGravity(Gravity.CENTER);
        int pad = dp(28);
        page.setPadding(pad, pad, pad, pad);
        scroll.addView(page, new ScrollView.LayoutParams(ScrollView.LayoutParams.MATCH_PARENT, ScrollView.LayoutParams.MATCH_PARENT));

        // A column no wider than a reading line, on a phone turned sideways too.
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        int screen = getResources().getDisplayMetrics().widthPixels - pad * 2;
        page.addView(col, new LinearLayout.LayoutParams(Math.min(screen, dp(420)), LinearLayout.LayoutParams.WRAP_CONTENT));

        // The start screen's word, cut out of the empty square round it (tools/gen-splash.mjs).
        BitmapFactory.Options whole = new BitmapFactory.Options();
        whole.inScaled = false;
        Bitmap square = BitmapFactory.decodeResource(getResources(), dark ? R.drawable.splash_word_dark : R.drawable.splash_word_light, whole);
        ImageView word = new ImageView(this);
        word.setImageBitmap(Bitmap.createBitmap(square, 211, 466, 730, 224));
        int wide = Math.min(screen, dp(300));
        LinearLayout.LayoutParams wordLp = new LinearLayout.LayoutParams(wide, wide * 224 / 730);
        wordLp.bottomMargin = dp(28);
        col.addView(word, wordLp);

        Typeface sans = Typeface.create("sans-serif", Typeface.NORMAL);
        col.addView(text("Allow file access?", 25, p.ink, sans), gap(10));
        TextView body = text(
            "Your boards will be saved in Documents/mbrd and stay there even if you uninstall the app.", 16, p.ink2, sans);
        body.setLineSpacing(dp(3), 1f);
        col.addView(body, gap(24));

        // The foot of the app's own dialogs: two equal halves, the action on the right.
        LinearLayout foot = new LinearLayout(this);
        foot.setBaselineAligned(false);
        Button later = button("Not now", p.ink, p.fill);
        later.setOnClickListener(v -> {
            notNow = true;
            recreate();
        });
        Button allow = button("Allow", Color.WHITE, Palette.ACCENT);
        allow.setOnClickListener(v -> allow());
        LinearLayout.LayoutParams left = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, 1f);
        left.setMarginEnd(dp(8));
        foot.addView(later, left);
        foot.addView(allow, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, 1f));
        col.addView(foot, gap(0));

        // Two of the wallpaper's peonies (pink-3), in the corners behind the page.
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(p.paper);
        // Dark already: Android's own darkening made it a lighter grey than the bands.
        if (Build.VERSION.SDK_INT >= 29) root.setForceDarkAllowed(false);
        ImageView low = flower(R.drawable.flower_foot);
        FrameLayout.LayoutParams lowLp = new FrameLayout.LayoutParams(dp(254), dp(232), Gravity.BOTTOM | Gravity.LEFT);
        lowLp.leftMargin = -dp(78);
        root.addView(low, lowLp);
        ImageView high = flower(R.drawable.flower_top);
        high.setScaleX(-1);
        FrameLayout.LayoutParams highLp = new FrameLayout.LayoutParams(dp(174), dp(106), Gravity.TOP | Gravity.RIGHT);
        highLp.rightMargin = -dp(78);
        highLp.topMargin = dp(55);
        root.addView(high, highLp);
        root.addView(scroll);
        // Never against the words or the buttons: the low one shrinks to its room, and either goes without it.
        low.setPivotX(dp(78));
        low.setPivotY(dp(232));
        col.addOnLayoutChangeListener((v, l, top, r, bottom, ol, ot, or, ob) -> {
            float fit = Math.min(1f, (page.getHeight() - bottom - dp(16)) / (float) dp(232));
            low.setScaleX(fit);
            low.setScaleY(fit);
            low.setVisibility(fit < 0.5f ? View.INVISIBLE : View.VISIBLE);
            high.setVisibility(top < dp(55 + 106 + 16) ? View.INVISIBLE : View.VISIBLE);
        });

        setContentView(root);
    }

    private ImageView flower(int picture) {
        ImageView view = new ImageView(this);
        view.setImageResource(picture);
        view.setVisibility(View.INVISIBLE);
        return view;
    }

    /** tokens.css's default palette, light and dark. */
    private enum Palette {
        LIGHT(PAPER, 0xFFE6E6E6, INK, 0xFF555555),
        DARK(0xFF171717, 0xFF313131, 0xFFEDEDED, 0xFFBDBDBD);

        /** The main button, the same in both. */
        static final int ACCENT = 0xFF056DFF;

        final int paper, fill, ink, ink2;

        Palette(int paper, int fill, int ink, int ink2) {
            this.paper = paper;
            this.fill = fill;
            this.ink = ink;
            this.ink2 = ink2;
        }
    }

    private TextView text(String s, int sp, int color, Typeface face) {
        TextView view = new TextView(this);
        view.setText(s);
        view.setTextColor(color);
        view.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        view.setTypeface(face);
        return view;
    }

    /** The app's dialog button with a ripple, without Material's caps, tint or raised shadow. */
    private Button button(String label, int fg, int bg) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setTextColor(fg);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        b.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        b.setStateListAnimator(null);
        // A least height, not a fixed one: large system text wraps to two lines.
        b.setMinHeight(dp(48));
        b.setBackgroundTintList(null);
        GradientDrawable fill = new GradientDrawable();
        fill.setCornerRadius(dp(12));
        fill.setColor(bg);
        int wash = (fg & 0x00FFFFFF) | 0x24000000;
        b.setBackground(new RippleDrawable(ColorStateList.valueOf(wash), fill, null));
        b.setPadding(dp(12), dp(8), dp(12), dp(8));
        return b;
    }

    /** Full width, with `belowDp` of space under it. */
    private LinearLayout.LayoutParams gap(int belowDp) {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.bottomMargin = dp(belowDp);
        return lp;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }
}
