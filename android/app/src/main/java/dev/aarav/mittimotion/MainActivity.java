package dev.aarav.mittimotion;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Register local plugins before the bridge is created (Capacitor requirement).
        registerPlugin(MediaImportPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
