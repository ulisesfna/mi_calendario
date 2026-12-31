package io.github.ulisesfna.calendario;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.service.notification.StatusBarNotification;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Alarmas del propio móvil. La app manda la lista de avisos de las próximas semanas y aquí se
 * programan con AlarmManager: suenan a su hora aunque la app esté cerrada, sin internet ni servidor.
 *
 * Cada aviso es un JSON: { id, at (ms), titulo, texto, nivel, repetirMin } y, según lo que sea, { tarea, inst } o { repaso }.
 * Niveles: visual · vibrate · sound · alarm (suena hasta 3 min) · persistent (hasta que la pares).
 */
final class Alarmas {

    static final String DISPARAR = "io.github.ulisesfna.calendario.DISPARAR";
    static final String POSPONER = "io.github.ulisesfna.calendario.POSPONER";
    static final String PARAR = "io.github.ulisesfna.calendario.PARAR";
    static final String REPETIR = "io.github.ulisesfna.calendario.REPETIR";
    static final String CALLAR = "io.github.ulisesfna.calendario.CALLAR";
    static final String HECHA = "io.github.ulisesfna.calendario.HECHA";

    private static final String PREFS = "alarmas";
    private static final int COLOR = 0xFF5B4BDB;
    private static final int MAX_REPETICIONES = 30;
    private static final long MINUTO = 60_000L;

    private Alarmas() {}

    static String canal(Context ctx, String nivel) {
        switch (nivel) {
            case "visual":
            case "vibrate":
                return "cal1-" + nivel;
            case "alarm":
            case "persistent":
                return Sonidos.canal(ctx, nivel);
            default:
                return Sonidos.canal(ctx, "sound");
        }
    }

    static boolean fuerte(String nivel) {
        return "alarm".equals(nivel) || "persistent".equals(nivel);
    }

    /** Un canal por intensidad (Android decide el sonido y la vibración por canal) */
    static void crearCanales(Context ctx) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);

        NotificationChannel c = new NotificationChannel(canal(ctx, "visual"), "Avisos silenciosos", NotificationManager.IMPORTANCE_LOW);
        c.setSound(null, null);
        c.enableVibration(false);
        nm.createNotificationChannel(c);

        c = new NotificationChannel(canal(ctx, "vibrate"), "Avisos con vibración", NotificationManager.IMPORTANCE_HIGH);
        c.setSound(null, null);
        c.enableVibration(true);
        c.setVibrationPattern(new long[] { 0, 200, 100, 200 });
        nm.createNotificationChannel(c);

        // Los que suenan dependen del sonido elegido (ver Sonidos)
        Sonidos.crearCanales(ctx);
    }

    // ---------------- Lista guardada (para volver a programarla tras reiniciar el móvil) ----------------

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static JSONArray leerLista(Context ctx, String clave) {
        try {
            return new JSONArray(prefs(ctx).getString(clave, "[]"));
        } catch (JSONException e) {
            return new JSONArray();
        }
    }

    private static void guardarLista(Context ctx, String clave, JSONArray lista) {
        prefs(ctx).edit().putString(clave, lista.toString()).apply();
    }

    /** Avisos pospuestos y pruebas: no vienen en la lista de la app, se guardan aparte */
    private static void guardarExtra(Context ctx, JSONObject a) {
        JSONArray viejos = leerLista(ctx, "extra");
        JSONArray nuevos = new JSONArray();
        long ahora = System.currentTimeMillis();
        for (int i = 0; i < viejos.length(); i++) {
            JSONObject x = viejos.optJSONObject(i);
            if (x != null && x.optLong("at") > ahora && x.optInt("id") != a.optInt("id")) nuevos.put(x);
        }
        nuevos.put(a);
        guardarLista(ctx, "extra", nuevos);
    }

    private static void quitarExtra(Context ctx, int id) {
        JSONArray viejos = leerLista(ctx, "extra");
        if (viejos.length() == 0) return;
        JSONArray nuevos = new JSONArray();
        long ahora = System.currentTimeMillis();
        for (int i = 0; i < viejos.length(); i++) {
            JSONObject x = viejos.optJSONObject(i);
            if (x != null && x.optLong("at") > ahora && x.optInt("id") != id) nuevos.put(x);
        }
        guardarLista(ctx, "extra", nuevos);
    }

    /** Hora del próximo aviso programado (0 si no hay) */
    static long siguiente(Context ctx) {
        long ahora = System.currentTimeMillis();
        long min = 0;
        for (String clave : new String[] { "lista", "extra" }) {
            JSONArray l = leerLista(ctx, clave);
            for (int i = 0; i < l.length(); i++) {
                JSONObject a = l.optJSONObject(i);
                long at = a == null ? 0 : a.optLong("at");
                if (at > ahora && (min == 0 || at < min)) min = at;
            }
        }
        return min;
    }

    // ---------------- Programar ----------------

    static PendingIntent pendiente(Context ctx, String accion, JSONObject a) {
        Intent i = new Intent(ctx, AlarmaReceiver.class).setAction(accion).putExtra("aviso", a.toString());
        return PendingIntent.getBroadcast(ctx, a.optInt("id"), i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static PendingIntent abrirApp(Context ctx, int id) {
        Intent i = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
        if (i == null) i = new Intent(ctx, MainActivity.class);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED);
        return PendingIntent.getActivity(ctx, id, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static boolean exactasPermitidas(Context ctx) {
        if (Build.VERSION.SDK_INT < 31) return true;
        return ctx.getSystemService(AlarmManager.class).canScheduleExactAlarms();
    }

    private static void poner(Context ctx, String accion, JSONObject a, long cuando) {
        AlarmManager am = ctx.getSystemService(AlarmManager.class);
        PendingIntent pi = pendiente(ctx, accion, a);
        try {
            if (exactasPermitidas(ctx)) {
                if (DISPARAR.equals(accion) && fuerte(a.optString("nivel"))) {
                    // Las alarmas, como las del despertador: Android no las retrasa nunca
                    am.setAlarmClock(new AlarmManager.AlarmClockInfo(cuando, abrirApp(ctx, a.optInt("id"))), pi);
                } else {
                    am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, cuando, pi);
                }
            } else {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, cuando, pi);
            }
        } catch (SecurityException e) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, cuando, pi);
        }
    }

    /** Sustituye los avisos programados por la lista nueva (la app la manda al abrirse y tras cada cambio) */
    static int programar(Context ctx, JSONArray nuevos) {
        AlarmManager am = ctx.getSystemService(AlarmManager.class);
        JSONArray viejos = leerLista(ctx, "lista");
        long ahora = System.currentTimeMillis();
        for (int i = 0; i < viejos.length(); i++) {
            JSONObject a = viejos.optJSONObject(i);
            // Los que tocan justo ahora se dejan: pueden estar a punto de sonar
            if (a != null && a.optLong("at") > ahora) am.cancel(pendiente(ctx, DISPARAR, a));
        }
        JSONArray guardados = new JSONArray();
        for (int i = 0; i < nuevos.length(); i++) {
            JSONObject a = nuevos.optJSONObject(i);
            if (a == null || a.optLong("at") <= ahora) continue;
            poner(ctx, DISPARAR, a, a.optLong("at"));
            guardados.put(a);
        }
        guardarLista(ctx, "lista", guardados);
        return guardados.length();
    }

    /** Tras reiniciar el móvil o actualizar la app, Android borra las alarmas: volver a ponerlas */
    static void reprogramar(Context ctx) {
        crearCanales(ctx);
        Sonidos.restaurar(ctx); // por si el móvil se apagó con el volumen de una alarma puesto
        long ahora = System.currentTimeMillis();
        for (String clave : new String[] { "lista", "extra" }) {
            JSONArray l = leerLista(ctx, clave);
            for (int i = 0; i < l.length(); i++) {
                JSONObject a = l.optJSONObject(i);
                if (a != null && a.optLong("at") > ahora) poner(ctx, DISPARAR, a, a.optLong("at"));
            }
        }
    }

    // ---------------- Mostrar ----------------

    static int icono(Context ctx) {
        int r = ctx.getResources().getIdentifier("ic_stat_cal", "drawable", ctx.getPackageName());
        return r != 0 ? r : android.R.drawable.ic_popup_reminder;
    }

    private static JSONObject copia(JSONObject a) {
        try {
            return new JSONObject(a.toString());
        } catch (JSONException e) {
            return new JSONObject();
        }
    }

    static boolean activa(Context ctx, int id) {
        NotificationManager nm = ctx.getSystemService(NotificationManager.class);
        for (StatusBarNotification s : nm.getActiveNotifications()) {
            if (s.getId() == id) return true;
        }
        return false;
    }

    private static final int REPASO_MAX = 3; // cosas sin acabar que se nombran (como MAX_LEFT en review.js)

    /**
     * Repaso de la noche: lo de mañana y lo que ha quedado sin hacer. La app lo prepara con días de
     * antelación; aquí se quita lo que se haya marcado mientras desde el widget o una notificación.
     * El texto es el mismo que en review.js → noticeText.
     */
    static String textoRepaso(Context ctx, JSONObject r) {
        Set<String> hechas = Widget.hechas(ctx);
        List<String> quedan = new ArrayList<>();
        JSONArray l = r.optJSONArray("quedan");
        for (int i = 0; l != null && i < l.length(); i++) {
            JSONObject q = l.optJSONObject(i);
            JSONArray ids = q == null ? null : q.optJSONArray("ids");
            int n = 0;
            for (int j = 0; ids != null && j < ids.length(); j++) if (!hechas.contains(ids.optString(j))) n++;
            if (n == 0) continue;
            quedan.add(q.optString("t") + (q.optBoolean("pasos") ? " (" + n + (n == 1 ? " paso)" : " pasos)") : ""));
        }
        StringBuilder s = new StringBuilder(r.optString("manana"));
        if (!quedan.isEmpty()) {
            s.append("\nSin acabar hoy: ").append(String.join("; ", quedan.subList(0, Math.min(REPASO_MAX, quedan.size()))));
            if (quedan.size() > REPASO_MAX) s.append(" y ").append(quedan.size() - REPASO_MAX).append(" más");
        } else if (r.optBoolean("habia")) {
            s.append("\n✓ Hoy no te ha quedado nada por hacer");
        }
        return s.toString();
    }

    /** Muestra el aviso. alertar=false lo deja en la barra sin sonido (alarma que ya sonó 3 min). */
    static void mostrar(Context ctx, JSONObject a, boolean alertar) {
        int id = a.optInt("id");
        quitarExtra(ctx, id);
        String nivel = a.optString("nivel", "sound");
        boolean fuerte = fuerte(nivel);
        boolean persistente = "persistent".equals(nivel);
        JSONObject repaso = a.optJSONObject("repaso");
        String texto = repaso != null ? textoRepaso(ctx, repaso) : a.optString("texto", "");
        Notification.Builder b = new Notification.Builder(ctx, alertar ? canal(ctx, nivel) : canal(ctx, "visual"))
            .setSmallIcon(icono(ctx))
            .setColor(COLOR)
            .setContentTitle(a.optString("titulo", "Aviso"))
            .setContentText(texto)
            .setStyle(new Notification.BigTextStyle().bigText(texto))
            .setWhen(a.optLong("at", System.currentTimeMillis()))
            .setShowWhen(true)
            .setCategory(fuerte ? Notification.CATEGORY_ALARM : Notification.CATEGORY_REMINDER)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setContentIntent(repaso != null ? Widget.abrirRepaso(ctx, id, repaso.optString("dia")) : abrirApp(ctx, id))
            .setAutoCancel(!persistente)
            .setOngoing(persistente && alertar);
        // Las tareas se pueden dar por hechas desde la propia notificación
        if (a.optBoolean("tarea") && !a.optString("inst").isEmpty()) {
            b.addAction(new Notification.Action.Builder((Icon) null, "✔ Hecha", pendiente(ctx, HECHA, a)).build());
        }
        b.addAction(new Notification.Action.Builder((Icon) null, "Posponer 10 min", pendiente(ctx, POSPONER, a)).build())
            .addAction(new Notification.Action.Builder((Icon) null, fuerte ? "Parar" : "Vale", pendiente(ctx, PARAR, a)).build());
        Notification n = b.build();
        // Las alarmas repiten su sonido sin parar hasta que se toca la notificación
        if (fuerte && alertar) n.flags |= Notification.FLAG_INSISTENT;
        // Volumen propio (ajuste de la app): se sube antes de que empiece a sonar
        if (alertar) Sonidos.subirVolumen(ctx, Sonidos.volumenDe(ctx, nivel), fuerte ? 3 * MINUTO + 10_000L : 20_000L);
        ctx.getSystemService(NotificationManager.class).notify(id, n);
        if (!alertar) return;

        long ahora = System.currentTimeMillis();
        if ("alarm".equals(nivel)) {
            poner(ctx, CALLAR, a, ahora + 3 * MINUTO);
        } else if (persistente) {
            int veces = a.optInt("veces", 0);
            if (veces < MAX_REPETICIONES) {
                JSONObject sig = copia(a);
                try {
                    sig.put("veces", veces + 1);
                } catch (JSONException ignored) {}
                poner(ctx, REPETIR, sig, ahora + Math.max(1, a.optInt("repetirMin", 2)) * MINUTO);
            }
        }
    }

    /** Quita el aviso y sus repeticiones */
    static void parar(Context ctx, JSONObject a) {
        AlarmManager am = ctx.getSystemService(AlarmManager.class);
        ctx.getSystemService(NotificationManager.class).cancel(a.optInt("id"));
        am.cancel(pendiente(ctx, REPETIR, a));
        am.cancel(pendiente(ctx, CALLAR, a));
        Sonidos.restaurar(ctx);
    }

    static void pararId(Context ctx, int id) {
        JSONObject a = new JSONObject();
        try {
            a.put("id", id);
        } catch (JSONException ignored) {}
        parar(ctx, a);
    }

    /**
     * «✔ Hecha»: quita el aviso, cancela los demás avisos de esa misma tarea y lo apunta para que
     * la app la marque como hecha la próxima vez que se abra (o ya mismo, si está abierta).
     */
    static void hecha(Context ctx, JSONObject a) {
        parar(ctx, a);
        String inst = a.optString("inst");
        if (inst.isEmpty()) return;
        AlarmManager am = ctx.getSystemService(AlarmManager.class);
        for (String clave : new String[] { "lista", "extra" }) {
            JSONArray l = leerLista(ctx, clave);
            JSONArray quedan = new JSONArray();
            for (int i = 0; i < l.length(); i++) {
                JSONObject x = l.optJSONObject(i);
                if (x == null) continue;
                if (inst.equals(x.optString("inst"))) {
                    am.cancel(pendiente(ctx, DISPARAR, x));
                    parar(ctx, x);
                } else {
                    quedan.put(x);
                }
            }
            guardarLista(ctx, clave, quedan);
        }
        JSONArray hechas = leerLista(ctx, "hechas");
        for (int i = 0; i < hechas.length(); i++) {
            if (inst.equals(hechas.optString(i))) return;
        }
        hechas.put(inst);
        guardarLista(ctx, "hechas", hechas);
    }

    /**
     * Quita una tarea de las marcadas como hechas, si la app aún no lo ha recogido (al abrirse vuelve a
     * programar sus avisos). Devuelve false si no estaba.
     */
    static boolean desmarcar(Context ctx, String inst) {
        JSONArray hechas = leerLista(ctx, "hechas"), quedan = new JSONArray();
        for (int i = 0; i < hechas.length(); i++) {
            if (!inst.equals(hechas.optString(i))) quedan.put(hechas.optString(i));
        }
        if (quedan.length() == hechas.length()) return false;
        guardarLista(ctx, "hechas", quedan);
        return true;
    }

    /** Devuelve (y olvida) las tareas marcadas como hechas desde las notificaciones o el widget */
    static JSONArray sacarHechas(Context ctx) {
        JSONArray l = leerLista(ctx, "hechas");
        guardarLista(ctx, "hechas", new JSONArray());
        return l;
    }

    static void posponer(Context ctx, JSONObject a, int minutos) {
        parar(ctx, a);
        JSONObject n = copia(a);
        long cuando = System.currentTimeMillis() + minutos * MINUTO;
        try {
            // Id nuevo (los de la app están por debajo de 0x40000000)
            n.put("id", 0x40000000 | (int) ((System.currentTimeMillis() / 1000) & 0x3FFFFFFF));
            n.put("at", cuando);
            n.remove("veces");
        } catch (JSONException ignored) {}
        guardarExtra(ctx, n);
        poner(ctx, DISPARAR, n, cuando);
    }

    /** Aviso de prueba de un nivel, ahora mismo (segundos=0) o dentro de unos segundos */
    static void probar(Context ctx, String nivel, int segundos, String titulo, String texto) {
        JSONObject a = new JSONObject();
        long cuando = System.currentTimeMillis() + Math.max(0, segundos) * 1000L;
        try {
            a.put("id", 0x7FF00000 + Math.abs(nivel.hashCode() % 1000));
            a.put("at", cuando);
            a.put("titulo", titulo);
            a.put("texto", texto);
            a.put("nivel", nivel);
            a.put("repetirMin", 1);
        } catch (JSONException ignored) {}
        parar(ctx, a);
        if (segundos <= 0) {
            mostrar(ctx, a, true);
        } else {
            guardarExtra(ctx, a);
            poner(ctx, DISPARAR, a, cuando);
        }
    }
}
