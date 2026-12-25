package io.github.ulisesfna.calendario;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.widget.RemoteViews;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Calendar;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Widget «Agenda» (4×3) de la pantalla de inicio: arriba, las tareas pendientes; debajo, la agenda
 * de los próximos días, que se desliza como en la app.
 *
 * La app prepara los datos (widget.json) cada vez que cambia algo. El widget solo los pinta: quita lo
 * de días pasados, pone «Hoy» / «Mañana» según la fecha real y da por hechas las tareas marcadas
 * con «✔ Hecha» en una notificación aunque la app no se haya abierto. Las filas se dibujan a medida
 * que aparecen al deslizar (WidgetServicio), no todas de golpe.
 */
public class Widget extends AppWidgetProvider {

    static final String ABRIR = "io.github.ulisesfna.calendario.WIDGET_ABRIR";
    private static final String PREFS = "widget";

    @Override
    public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        for (int id : ids) pintar(ctx, mgr, id);
        mgr.notifyAppWidgetViewDataChanged(ids, res(ctx, "w_lista", "id"));
    }

    /** Datos nuevos (o tarea hecha desde una notificación): volver a pintar todos los widgets */
    static void actualizar(Context ctx) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
        int[] ids = mgr.getAppWidgetIds(new ComponentName(ctx, Widget.class));
        if (ids == null || ids.length == 0) return;
        for (int id : ids) pintar(ctx, mgr, id);
        mgr.notifyAppWidgetViewDataChanged(ids, res(ctx, "w_lista", "id"));
    }

    static int res(Context ctx, String nombre, String tipo) {
        return ctx.getResources().getIdentifier(nombre, tipo, ctx.getPackageName());
    }

    private static void pintar(Context ctx, AppWidgetManager mgr, int id) {
        RemoteViews v = new RemoteViews(ctx.getPackageName(), res(ctx, "widget", "layout"));
        int n = pendientes(ctx);
        v.setTextViewText(res(ctx, "w_pendientes", "id"), n == 0 ? "✓ Nada pendiente" : "⏳ " + n + (n == 1 ? " pendiente" : " pendientes"));

        // La lista la rellena WidgetServicio (una Uri distinta por widget, para que Android no las mezcle)
        Intent servicio = new Intent(ctx, WidgetServicio.class)
            .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
        servicio.setData(Uri.parse("calendario://widget/" + id));
        int lista = res(ctx, "w_lista", "id");
        v.setRemoteAdapter(lista, servicio);
        v.setEmptyView(lista, res(ctx, "w_vacio", "id"));

        // Tocar una fila: abrir ese elemento en la app (cada fila añade sus datos a esta plantilla)
        int mutable = Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0;
        v.setPendingIntentTemplate(lista, PendingIntent.getActivity(ctx, 9100,
            new Intent(ctx, MainActivity.class).setAction(ABRIR), PendingIntent.FLAG_UPDATE_CURRENT | mutable));
        // Cabecera: la agenda; «＋»: crear
        v.setOnClickPendingIntent(res(ctx, "w_cabecera", "id"), abrir(ctx, 9101, "agenda"));
        v.setOnClickPendingIntent(res(ctx, "w_vacio", "id"), abrir(ctx, 9101, "agenda"));
        v.setOnClickPendingIntent(res(ctx, "w_nuevo", "id"), abrir(ctx, 9102, "nuevo"));
        mgr.updateAppWidget(id, v);
    }

    private static PendingIntent abrir(Context ctx, int codigo, String que) {
        Intent i = new Intent(ctx, MainActivity.class).setAction(ABRIR + "." + que).putExtra("w_vista", que);
        return PendingIntent.getActivity(ctx, codigo, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    // ---------------- Datos ----------------

    static File archivo(Context ctx) {
        return new File(ctx.getFilesDir(), "widget.json");
    }

    /** La app manda los datos de la agenda (JSON preparado en native.js → widgetData) */
    static void guardar(Context ctx, String json) throws Exception {
        File tmp = new File(ctx.getFilesDir(), "widget.json.tmp");
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            out.write(json.getBytes(StandardCharsets.UTF_8));
        }
        if (!tmp.renameTo(archivo(ctx))) throw new Exception("No se pudo guardar el widget");
        actualizar(ctx);
    }

    static JSONObject leer(Context ctx) {
        try {
            return new JSONObject(new String(Files.readAllBytes(archivo(ctx).toPath()), StandardCharsets.UTF_8));
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    /** Tareas marcadas con «✔ Hecha» en una notificación que la app aún no ha recogido */
    static Set<String> hechas(Context ctx) {
        Set<String> s = new HashSet<>();
        JSONArray l = Alarmas.leerLista(ctx, "hechas");
        for (int i = 0; i < l.length(); i++) s.add(l.optString(i));
        return s;
    }

    static long hoy() {
        Calendar c = Calendar.getInstance();
        c.set(Calendar.HOUR_OF_DAY, 0);
        c.set(Calendar.MINUTE, 0);
        c.set(Calendar.SECOND, 0);
        c.set(Calendar.MILLISECOND, 0);
        return c.getTimeInMillis();
    }

    /**
     * Pendientes como en la app (Agenda → ⏳ Pendientes): las que ya lo eran al preparar los datos y
     * las tareas de la lista que lo han pasado a ser desde entonces (venció su plazo, o las «sin fin»
     * que empezaron un día anterior). Sin contar las hechas desde una notificación.
     */
    static int pendientes(Context ctx) {
        JSONObject d = leer(ctx);
        Set<String> hechas = hechas(ctx), vistas = new HashSet<>();
        long ahora = System.currentTimeMillis(), hoy = hoy();
        int n = 0;
        JSONArray p = d.optJSONArray("pendientes");
        for (int i = 0; p != null && i < p.length(); i++) {
            String id = p.optString(i);
            if (vistas.add(id) && !hechas.contains(id)) n++;
        }
        JSONArray f = d.optJSONArray("filas");
        for (int i = 0; f != null && i < f.length(); i++) {
            JSONObject x = f.optJSONObject(i);
            if (x == null || !x.optBoolean("task") || x.optBoolean("done")) continue;
            String id = x.optString("id");
            boolean ya = x.optBoolean("oe") ? x.optLong("s") < hoy : x.optLong("e") <= ahora;
            if (ya && !hechas.contains(id) && vistas.add(id)) n++;
        }
        return n;
    }

    // ---------------- Al tocar el widget ----------------

    /** Qué abrir en la app (lo recoge la app con Alarmas.abrirPendiente) */
    static boolean guardarAbrir(Context ctx, Intent i) {
        if (i == null || i.getAction() == null || !i.getAction().startsWith(ABRIR)) return false;
        JSONObject o = new JSONObject();
        try {
            o.put("vista", i.getStringExtra("w_vista"));
            o.put("inst", i.getStringExtra("w_inst"));
            o.put("dia", i.getStringExtra("w_dia"));
        } catch (Exception ignored) {}
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString("abrir", o.toString()).apply();
        return true;
    }

    static String sacarAbrir(Context ctx) {
        android.content.SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String s = p.getString("abrir", null);
        p.edit().remove("abrir").apply();
        return s;
    }
}
