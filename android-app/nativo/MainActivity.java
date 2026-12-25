package io.github.ulisesfna.calendario;

import android.content.Intent;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Versión de la web que se va a usar (la descargada, si hay una lista), antes de que Capacitor la cargue
        try {
            Actualizar.alArrancar(this);
        } catch (Exception ignored) {
            // Ante cualquier problema, la web que trae el APK
        }
        // Abierta desde el widget: apuntar qué abrir (la app lo pide al arrancar). No al recrearse
        // (savedInstanceState), para no volver a abrir lo mismo; y se olvida la acción, porque
        // Capacitor vuelve a pasar este intent por onNewIntent al arrancar.
        if (savedInstanceState == null && Widget.guardarAbrir(this, getIntent())) setIntent(new Intent(Intent.ACTION_MAIN));
        // Los plugins propios se registran antes de crear la app
        registerPlugin(AlarmasPlugin.class);
        super.onCreate(savedInstanceState);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        // Widget tocado con la app ya abierta
        if (Widget.guardarAbrir(this, intent)) AlarmasPlugin.avisarAbrir();
    }
}
