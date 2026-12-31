package io.github.ulisesfna.calendario;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;

/**
 * Recibe los toques en las filas del widget. No se ve (Theme.NoDisplay): marca la tarea como hecha y
 * termina, o abre la app en lo que se ha tocado. Hace falta porque Android solo admite una acción por
 * lista, y desde una actividad se pueden hacer las dos cosas.
 */
public class WidgetToque extends Activity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Intent i = getIntent();
        String hecha = i == null ? null : i.getStringExtra("w_hecha");
        try {
            if (hecha != null) {
                Widget.alternarHecha(getApplicationContext(), hecha);
            } else {
                Intent app = new Intent(this, MainActivity.class).setAction(Widget.ABRIR).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                if (i != null && i.getExtras() != null) app.putExtras(i.getExtras());
                startActivity(app);
            }
        } finally {
            finish(); // obligatorio antes de acabar de abrirse (Theme.NoDisplay)
        }
    }
}
