package com.openmercy.app;

import android.graphics.Color;
import android.os.Bundle;
import android.view.View;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(ShareFilePlugin.class);
        super.onCreate(savedInstanceState);
        // No web view on this phone: Capacitor shows its own message instead.
        if (bridge == null) return;
        startBelowStatusBar();
        handleBackButton();
    }

    /**
     * Starts the page below the status bar and any camera cutout, as the
     * iPhone app and Chrome do, so the web's top bars never sit under the
     * clock. The page pads for the other edges itself with
     * env(safe-area-inset-*).
     */
    private void startBelowStatusBar() {
        View page = (View) bridge.getWebView().getParent();
        page.setBackgroundColor(Color.rgb(10, 10, 11));
        int bars = WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout();
        ViewCompat.setOnApplyWindowInsetsListener(page, (view, insets) -> {
            Insets edges = insets.getInsets(bars);
            view.setPadding(0, edges.top, 0, 0);
            return new WindowInsetsCompat.Builder(insets)
                .setInsets(bars, Insets.of(edges.left, 0, edges.right, edges.bottom))
                .build();
        });
        ViewCompat.requestApplyInsets(page);
    }

    /** The page decides what back does (src/utils/androidApp.ts). */
    private void handleBackButton() {
        WebView web = bridge.getWebView();
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                web.evaluateJavascript("window.omAndroidBack ? omAndroidBack() : 'leave'", answer -> {
                    // To the background, so a game or a sign-in is still there on return.
                    if (!"\"stay\"".equals(answer)) moveTaskToBack(true);
                });
            }
        });
    }
}
