package io.github.ulisesfna.calendario;

import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.widget.RemoteViews;
import android.widget.RemoteViewsService;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.List;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Filas de la lista del widget. Android solo pide las que se ven (y alguna más) a medida que se
 * desliza, así que aunque haya semanas de datos, solo se dibuja lo que aparece en pantalla.
 */
public class WidgetServicio extends RemoteViewsService {

    @Override
    public RemoteViewsFactory onGetViewFactory(Intent intent) {
        return new Filas(getApplicationContext());
    }

    /** Una fila: cabecera de día, elemento o pie («ver más en la app») */
    private static final class Fila {
        final int tipo; // 0 día · 1 elemento · 2 pie
        final String texto;
        final JSONObject x;
        final boolean hecha;

        Fila(int tipo, String texto, JSONObject x, boolean hecha) {
            this.tipo = tipo;
            this.texto = texto;
            this.x = x;
            this.hecha = hecha;
        }
    }

    static final class Filas implements RemoteViewsFactory {
        private static final String[] DIAS = { "domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado" };
        private static final String[] MESES = { "enero", "febrero", "marzo", "abril", "mayo", "junio", "julio",
            "agosto", "septiembre", "octubre", "noviembre", "diciembre" };

        private final Context ctx;
        private final List<Fila> filas = new ArrayList<>();

        Filas(Context ctx) {
            this.ctx = ctx;
        }

        @Override public void onCreate() {}

        @Override public void onDestroy() {
            filas.clear();
        }

        /** Vuelve a leer los datos (al poner el widget, cuando la app manda datos nuevos y cada 30 min) */
        @Override
        public void onDataSetChanged() {
            filas.clear();
            JSONObject d = Widget.leer(ctx);
            JSONArray l = d.optJSONArray("filas");
            if (l == null) return;
            Set<String> hechas = Widget.hechas(ctx);
            if (Widget.verPendientes(ctx)) {
                List<JSONObject> pend = Widget.listaPendientes(d);
                if (!pend.isEmpty()) filas.add(new Fila(0, "⏳ Pendientes", null, false));
                for (JSONObject x : pend) filas.add(new Fila(1, null, x, hechas.contains(x.optString("id"))));
            }
            long hoy = Widget.hoy();
            String hoyK = clave(hoy), mananaK = clave(hoy + 36 * 3600_000L);
            // Por día (sin cambiar el orden de la app dentro de cada día), para no repetir cabeceras
            List<JSONObject> orden = new ArrayList<>();
            for (int i = 0; i < l.length(); i++) {
                JSONObject x = l.optJSONObject(i);
                if (x != null) orden.add(x);
            }
            orden.sort((a, b) -> a.optString("d").compareTo(b.optString("d")));
            String ultimo = null;
            for (JSONObject x : orden) {
                String dia = x.optString("d");
                if (dia.compareTo(hoyK) < 0) continue; // días que ya pasaron (la app no se ha abierto desde entonces)
                if (!dia.equals(ultimo)) {
                    filas.add(new Fila(0, titulo(dia, hoyK, mananaK), null, false));
                    ultimo = dia;
                }
                filas.add(new Fila(1, null, x, x.optBoolean("done") || hechas.contains(x.optString("id"))));
            }
            if (!filas.isEmpty()) filas.add(new Fila(2, "Ver más en la agenda →", null, false));
        }

        private static String clave(long t) {
            Calendar c = Calendar.getInstance();
            c.setTimeInMillis(t);
            return String.format(java.util.Locale.ROOT, "%04d-%02d-%02d", c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1, c.get(Calendar.DAY_OF_MONTH));
        }

        private static String titulo(String k, String hoyK, String mananaK) {
            Calendar c = Calendar.getInstance();
            c.set(Integer.parseInt(k.substring(0, 4)), Integer.parseInt(k.substring(5, 7)) - 1, Integer.parseInt(k.substring(8, 10)));
            String fecha = c.get(Calendar.DAY_OF_MONTH) + " de " + MESES[c.get(Calendar.MONTH)];
            String dia = k.equals(hoyK) ? "Hoy" : k.equals(mananaK) ? "Mañana" : cap(DIAS[c.get(Calendar.DAY_OF_WEEK) - 1]);
            return dia + " · " + fecha;
        }

        private static String cap(String s) {
            return Character.toUpperCase(s.charAt(0)) + s.substring(1);
        }

        @Override
        public int getCount() {
            return filas.size();
        }

        @Override
        public RemoteViews getViewAt(int pos) {
            if (pos < 0 || pos >= filas.size()) return null;
            Fila f = filas.get(pos);
            String pkg = ctx.getPackageName();
            if (f.tipo != 1) {
                RemoteViews v = new RemoteViews(pkg, Widget.res(ctx, "widget_dia", "layout"));
                int txt = Widget.res(ctx, "w_dia_txt", "id");
                v.setTextViewText(txt, f.texto);
                Intent fill = new Intent();
                String dia = diaDe(pos);
                if (f.tipo == 2 || dia == null || dia.isEmpty()) fill.putExtra("w_vista", "agenda"); // pie o «Pendientes»
                else fill.putExtra("w_vista", "dia").putExtra("w_dia", dia);
                v.setOnClickFillInIntent(Widget.res(ctx, "w_dia_raiz", "id"), fill);
                return v;
            }
            JSONObject x = f.x;
            RemoteViews v = new RemoteViews(pkg, Widget.res(ctx, "widget_fila", "layout"));
            v.setTextViewText(Widget.res(ctx, "w_hora", "id"), x.optString("h"));
            String icono = x.optString("i");
            String titulo = (f.hecha ? "✔ " : "") + x.optString("pm") + (icono.isEmpty() ? "" : icono + " ") + x.optString("t");
            int tit = Widget.res(ctx, "w_tit", "id");
            v.setTextViewText(tit, titulo);
            int suave = ctx.getColor(Widget.res(ctx, "w_suave", "color"));
            v.setTextColor(tit, f.hecha ? suave : ctx.getColor(Widget.res(ctx, "w_texto", "color")));
            String meta = x.optString("m");
            int m = Widget.res(ctx, "w_meta", "id");
            v.setTextViewText(m, meta);
            v.setViewVisibility(m, meta.isEmpty() ? android.view.View.GONE : android.view.View.VISIBLE);
            int color;
            try {
                color = Color.parseColor(x.optString("c", "#6b7280"));
            } catch (IllegalArgumentException e) {
                color = 0xFF6B7280;
            }
            v.setInt(Widget.res(ctx, "w_barra", "id"), "setBackgroundColor", f.hecha ? suave : color);
            // Casilla: solo en lo que se puede marcar y que la app no tenga ya como hecho (ahí se desmarca)
            int ok = Widget.res(ctx, "w_ok", "id");
            boolean marcable = x.optBoolean("chk") && !x.optBoolean("done");
            v.setViewVisibility(ok, marcable ? android.view.View.VISIBLE : android.view.View.GONE);
            if (marcable) {
                v.setImageViewResource(ok, Widget.res(ctx, f.hecha ? "w_ok_si" : "w_ok_no", "drawable"));
                v.setContentDescription(ok, f.hecha ? "Desmarcar" : "Marcar como hecha");
                v.setOnClickFillInIntent(ok, new Intent().putExtra("w_hecha", x.optString("id")));
            }
            v.setOnClickFillInIntent(Widget.res(ctx, "w_fila", "id"),
                new Intent().putExtra("w_inst", x.optString("id")).putExtra("w_dia", x.optString("d")));
            return v;
        }

        /** Día de la cabecera en la posición `pos` (el de la fila siguiente) */
        private String diaDe(int pos) {
            for (int i = pos + 1; i < filas.size(); i++) {
                if (filas.get(i).tipo == 1) return filas.get(i).x.optString("d");
            }
            return null;
        }

        @Override public RemoteViews getLoadingView() {
            return null;
        }

        @Override public int getViewTypeCount() {
            return 2;
        }

        @Override public long getItemId(int pos) {
            Fila f = filas.get(pos);
            return f.tipo == 1 ? (f.x.optString("id") + "@" + f.x.optString("d") + f.x.optString("h")).hashCode() : ("dia:" + f.texto + pos).hashCode();
        }

        @Override public boolean hasStableIds() {
            return true;
        }
    }
}
