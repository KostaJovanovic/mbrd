package com.valjdakosta.mbrd;

import android.content.ComponentName;
import android.content.Context;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;

/**
 * The launcher icon chosen in Settings (web/assets/js/ui/app-icon.ts). Desktop
 * twin: desktop/app-icon.ts. Android has no call for it: each icon is an
 * activity-alias in the manifest, and the chosen one is the only one enabled.
 *
 * The default icon's alias is named .MainActivity, which was the activity's own
 * name before there was a choice: a shortcut on a home screen points at that
 * name, and one that stops existing is taken off the screen.
 */
final class MbrdIcon {

    // Not the package name, which a debug copy may have a suffix on.
    private static final String CLASSES = "com.valjdakosta.mbrd.";
    private static final String DEFAULT = CLASSES + "MainActivity";
    private static final String CHOICE = CLASSES + "Icon_";

    private MbrdIcon() {}

    /** Put this icon on. The page sends it at every start, so nothing is
     *  touched that is already right: each change makes a launcher redraw. */
    static void set(Context ctx, String id) throws PackageManager.NameNotFoundException {
        PackageManager pm = ctx.getPackageManager();
        ActivityInfo[] all = pm.getPackageInfo(ctx.getPackageName(),
            PackageManager.GET_ACTIVITIES | PackageManager.MATCH_DISABLED_COMPONENTS).activities;
        String wanted = DEFAULT;
        for (ActivityInfo a : all) {
            if (a.name.equals(CHOICE + id.replace('-', '_'))) wanted = a.name;
        }
        // The new one first, so there is never a moment with no way in.
        put(ctx, pm, wanted, true);
        for (ActivityInfo a : all) {
            boolean icon = a.name.equals(DEFAULT) || a.name.startsWith(CHOICE);
            if (icon && !a.name.equals(wanted)) put(ctx, pm, a.name, false);
        }
        MbrdHome.redraw(ctx);
    }

    /** The launcher entry that is on: Android shows an icon's rows (MbrdHome) on that one only. */
    static ComponentName entry(Context ctx) {
        ComponentName fallback = new ComponentName(ctx.getPackageName(), DEFAULT);
        try {
            // Without MATCH_DISABLED_COMPONENTS only the one that is on is listed.
            ActivityInfo[] on = ctx.getPackageManager()
                .getPackageInfo(ctx.getPackageName(), PackageManager.GET_ACTIVITIES).activities;
            if (on != null) for (ActivityInfo a : on) {
                if (a.name.startsWith(CHOICE)) return new ComponentName(ctx.getPackageName(), a.name);
            }
        } catch (PackageManager.NameNotFoundException e) {
            // This app is installed: it is running.
        }
        return fallback;
    }

    private static void put(Context ctx, PackageManager pm, String name, boolean on) {
        ComponentName alias = new ComponentName(ctx.getPackageName(), name);
        int now = pm.getComponentEnabledSetting(alias);
        boolean isOn = now == PackageManager.COMPONENT_ENABLED_STATE_DEFAULT
            ? name.equals(DEFAULT) : now == PackageManager.COMPONENT_ENABLED_STATE_ENABLED;
        if (isOn == on) return;
        pm.setComponentEnabledSetting(alias,
            on ? PackageManager.COMPONENT_ENABLED_STATE_ENABLED : PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
            PackageManager.DONT_KILL_APP);
    }
}
