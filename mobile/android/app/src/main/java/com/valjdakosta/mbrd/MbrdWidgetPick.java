package com.valjdakosta.mbrd;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProviderInfo;
import android.content.Intent;
import android.os.Bundle;
import androidx.appcompat.app.AlertDialog;
import androidx.appcompat.app.AppCompatActivity;
import java.io.File;
import java.util.List;

/**
 * Asks which board a new widget shows. The launcher starts it as the widget is
 * put down, and again from the widget's own settings (Android 12). Any app can
 * start it too, so it answers only for a widget that is this app's.
 */
public class MbrdWidgetPick extends AppCompatActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        int id = getIntent().getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
        Intent answer = new Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
        // Until something is chosen: Android then takes the widget back off.
        setResult(RESULT_CANCELED, answer);
        AppWidgetProviderInfo info = AppWidgetManager.getInstance(this).getAppWidgetInfo(id);
        if (info == null || !getPackageName().equals(info.provider.getPackageName())) {
            finish();
            return;
        }
        List<File> boards = MbrdHome.recent(this);
        String[] rows = new String[boards.size() + 1];
        rows[0] = "The last board";
        for (int i = 0; i < boards.size(); i++) rows[i + 1] = MbrdHome.title(boards.get(i));
        AlertDialog dialog = new AlertDialog.Builder(this)
            .setTitle("Which board?")
            .setItems(rows, (d, at) -> {
                MbrdWidget.choose(this, id, at == 0 ? "" : boards.get(at - 1).getName());
                setResult(RESULT_OK, answer);
            })
            .create();
        dialog.setOnDismissListener(d -> finish());
        dialog.show();
    }
}
