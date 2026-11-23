package dev.aarav.mittimotion;

import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.Window;

import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    /** Mitti "warm basalt" app background — matches --bg / capacitor backgroundColor. */
    private static final String SYSTEM_BAR_COLOR = "#12100E";

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Register local plugins before the bridge is created (Capacitor requirement).
        registerPlugin(MediaImportPlugin.class);
        super.onCreate(savedInstanceState);
        configureSystemBars();
    }

    /**
     * Keep the status and navigation bars on the warm-obsidian surface with light
     * icons, so EditorTopBar is never washed out by a stock blue/white bar or a grey
     * gesture-navigation scrim.
     *
     * minSdk is 26, so the two newest calls are guarded: setNavigationBarDividerColor is
     * API 28 and setNavigationBarContrastEnforced is API 29. On
     * API 35+ (targetSdk 35) the platform enforces edge-to-edge and ignores the bar
     * colours: the transparent bars then show the #12100E window background, and the
     * web layer squares its own padding with env(safe-area-inset-*); the icon
     * appearance below is what keeps those bars readable on every API level.
     */
    @SuppressWarnings("deprecation")
    private void configureSystemBars() {
        Window window = getWindow();
        int barColor = Color.parseColor(SYSTEM_BAR_COLOR);

        window.setStatusBarColor(barColor);
        window.setNavigationBarColor(barColor);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.setNavigationBarDividerColor(Color.TRANSPARENT);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            // Never let the system dim/blur the navigation bar into an opaque grey.
            window.setNavigationBarContrastEnforced(false);
        }

        // Light (white) status/navigation icons on the dark warm-obsidian bars.
        WindowInsetsControllerCompat controller =
                WindowCompat.getInsetsController(window, window.getDecorView());
        controller.setAppearanceLightStatusBars(false);
        controller.setAppearanceLightNavigationBars(false);
    }
}
