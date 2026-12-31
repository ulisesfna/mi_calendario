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
import java.util.ArrayList;
import java.util.Calendar;
import java.util.HashSet;
import java.util.List;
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
 *
 * Las tareas llevan una casilla para marcarlas como hechas sin abrir la app (WidgetToque), y al tocar
 * el contador de pendientes se despliegan al principio de la lista.
 */
public class Widget extends AppWidgetProvider {

    static final String ABRIR = "io.github.ulisesfna.calendario.WIDGET_ABRIR";
    private static final String DESPLEGAR = "io.github.ulisesfna.calendario.WIDGET_DESPLEGAR";
    private static final String PREFS = "widget";

    @Override
    public void onReceive(Context ctx, Intent intent) {
        if (DESPLEGAR.equals(intent.getAction())) {
            // Contador de pendientes: mostrar u ocultar la lista de pendientes
            prefs(ctx).edit().putBoolean("verPendientes", !verPendientes(ctx)).commit();
            actualizar(ctx);
            return;
        }
        super.onReceive(ctx, intent);
    }

    private static android.content.SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static boolean verPendientes(Context ctx) {
        return prefs(ctx).getBoolean("verPendientes", false);
    }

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
        int contador = res(ctx, "w_pendientes", "id");
        v.setTextViewText(contador, n == 0 ? "✓ Nada pendiente"
            : "⏳ " + n + (n == 1 ? " pendiente " : " pendientes ") + (verPendientes(ctx) ? "▴" : "▾"));
        v.setOnClickPendingIntent(contador, PendingIntent.getBroadcast(ctx, 9103,
            new Intent(ctx, Widget.class).setAction(DESPLEGAR), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));

        // La lista la rellena WidgetServicio (una Uri distinta por widget, para que Android no las mezcle)
        Intent servicio = new Intent(ctx, WidgetServicio.class)
            .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
        servicio.setData(Uri.parse("calendario://widget/" + id));
        int lista = res(ctx, "w_lista", "id");
        v.setRemoteAdapter(lista, servicio);
        v.setEmptyView(lista, res(ctx, "w_vacio", "id"));

        // Tocar una fila: abrirla en la app o, en su casilla, marcarla (cada una añade sus datos a esta plantilla)
        int mutable = Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0;
        v.setPendingIntentTemplate(lista, PendingIntent.getActivity(ctx, 9100,
            new Intent(ctx, WidgetToque.class).setAction(ABRIR), PendingIntent.FLAG_UPDATE_CURRENT | mutable));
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

    /** Al tocar el aviso del repaso de la noche: la app abre su pantalla (igual que lo tocado en el widget) */
    static PendingIntent abrirRepaso(Context ctx, int codigo, String dia) {
        Intent i = new Intent(ctx, MainActivity.class).setAction(ABRIR + ".repaso").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            .putExtra("w_vista", "repaso").putExtra("w_dia", dia);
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
     * que empezaron un día anterior). Incluye las recién marcadas como hechas, que se ven tachadas
     * hasta que la app las recoge.
     */
    static List<JSONObject> listaPendientes(JSONObject d) {
        List<JSONObject> out = new ArrayList<>();
        Set<String> vistas = new HashSet<>();
        long ahora = System.currentTimeMillis(), hoy = hoy();
        JSONArray p = d.optJSONArray("pendientes");
        for (int i = 0; p != null && i < p.length(); i++) {
            JSONObject x = p.optJSONObject(i);
            if (x != null && vistas.add(x.optString("id"))) out.add(x);
        }
        JSONArray f = d.optJSONArray("filas");
        for (int i = 0; f != null && i < f.length(); i++) {
            JSONObject x = f.optJSONObject(i);
            if (x == null || !x.optBoolean("task") || x.optBoolean("done")) continue;
            boolean ya = x.optBoolean("oe") ? x.optLong("s") < hoy : x.optLong("e") <= ahora;
            if (ya && vistas.add(x.optString("id"))) out.add(x);
        }
        return out;
    }

    /** Cuántas quedan por hacer */
    static int pendientes(Context ctx) {
        Set<String> hechas = hechas(ctx);
        int n = 0;
        for (JSONObject x : listaPendientes(leer(ctx))) if (!hechas.contains(x.optString("id"))) n++;
        return n;
    }

    /** Casilla de una tarea: marcarla como hecha o, si la app aún no lo ha recogido, desmarcarla */
    static void alternarHecha(Context ctx, String inst) {
        if (!Alarmas.desmarcar(ctx, inst)) {
            JSONObject a = new JSONObject();
            try {
                a.put("inst", inst);
            } catch (org.json.JSONException ignored) {}
            Alarmas.hecha(ctx, a);
            AlarmasPlugin.avisarHechas(); // si la app está abierta, que lo apunte ya
        }
        actualizar(ctx);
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
        prefs(ctx).edit().putString("abrir", o.toString()).apply();
        return true;
    }

    static String sacarAbrir(Context ctx) {
        android.content.SharedPreferences p = prefs(ctx);
        String s = p.getString("abrir", null);
        p.edit().remove("abrir").apply();
        return s;
    }
}
