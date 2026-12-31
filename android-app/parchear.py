"""Paso 2 de la compilación del APK: adapta el proyecto Android que crea `npx cap add android`.

· Copia el código nativo de las alarmas (carpeta nativo/) y lo registra en el manifiesto.
· Permisos: notificaciones, alarmas exactas, arranque del móvil, batería.
· Icono, icono de notificación, pantalla de carga y sonido de alarma (generado aquí).
· Android 8 como mínimo y número de versión = número de compilación (BUILD).
"""
import glob
import json
import math
import os
import re
import shutil
import struct
import wave

AQUI = os.path.dirname(os.path.abspath(__file__))
APP = os.path.join(AQUI, 'android', 'app')
MAIN = os.path.join(APP, 'src', 'main')
RES = os.path.join(MAIN, 'res')
with open(os.path.join(AQUI, 'capacitor.config.json'), encoding='utf-8') as f:
    APP_ID = json.load(f)['appId']
BUILD = int(os.environ.get('BUILD') or 1)


def leer(ruta):
    with open(ruta, encoding='utf-8') as f:
        return f.read()


def escribir(ruta, texto):
    os.makedirs(os.path.dirname(ruta), exist_ok=True)
    with open(ruta, 'w', encoding='utf-8') as f:
        f.write(texto)


def cambiar(ruta, patron, nuevo, obligatorio=True):
    texto = leer(ruta)
    texto2, n = re.subn(patron, nuevo, texto, count=1)
    if obligatorio and n == 0:
        raise SystemExit(f'{ruta}: no se encontró {patron!r}')
    escribir(ruta, texto2)


# ---------------- Código nativo ----------------

paquete = os.path.join(MAIN, 'java', *APP_ID.split('.'))
os.makedirs(paquete, exist_ok=True)
for java in glob.glob(os.path.join(AQUI, 'nativo', '*.java')):
    shutil.copy2(java, paquete)  # MainActivity.java sustituye a la de la plantilla

# Huella de la parte nativa (la calcula apk.yml): la app web descargada solo se usa si coincide
NATIVO = os.environ.get('NATIVO') or 'local'
REPO = os.environ.get('REPO') or 'ulisesfna/mi_calendario'
escribir(os.path.join(paquete, 'Version.java'), f'''package {APP_ID};

/** Generado al compilar (parchear.py) */
final class Version {{
    static final String NATIVO = {json.dumps(NATIVO)};
    static final String REPO = {json.dumps(REPO)};
}}
''')

# ---------------- Manifiesto ----------------

manifiesto = os.path.join(MAIN, 'AndroidManifest.xml')
permisos = '''    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
    <uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />
    <uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM" android:maxSdkVersion="32" />
    <uses-permission android:name="android.permission.USE_EXACT_ALARM" />
    <uses-permission android:name="android.permission.VIBRATE" />
    <uses-permission android:name="android.permission.WAKE_LOCK" />
    <uses-permission android:name="android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS" />
    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />
    <uses-permission android:name="android.permission.UPDATE_PACKAGES_WITHOUT_USER_ACTION" />
</manifest>'''
receptor = f'''        <receiver android:name="{APP_ID}.AlarmaReceiver" android:exported="false">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED" />
                <action android:name="android.intent.action.QUICKBOOT_POWERON" />
                <action android:name="android.intent.action.MY_PACKAGE_REPLACED" />
                <action android:name="android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED" />
            </intent-filter>
        </receiver>
    </application>'''
cambiar(manifiesto, r'</application>', receptor)
cambiar(manifiesto, r'</manifest>\s*$', permisos)

# ---------------- Widget «Agenda» (Widget.java, WidgetServicio.java) ----------------

cambiar(manifiesto, r'</application>', f'''        <receiver android:name="{APP_ID}.Widget" android:exported="true" android:label="Agenda">
            <intent-filter>
                <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />
            </intent-filter>
            <meta-data android:name="android.appwidget.provider" android:resource="@xml/widget_info" />
        </receiver>
        <activity android:name="{APP_ID}.WidgetToque" android:exported="false" android:theme="@android:style/Theme.NoDisplay"
            android:excludeFromRecents="true" android:noHistory="true" android:taskAffinity="" />
        <service android:name="{APP_ID}.WidgetServicio" android:permission="android.permission.BIND_REMOTEVIEWS" android:exported="false" />
    </application>''')

# 4×3 casillas; se puede cambiar de tamaño. Cada 30 min vuelve a mirar la fecha (Hoy / Mañana, días pasados)
escribir(os.path.join(RES, 'xml', 'widget_info.xml'), '''<?xml version="1.0" encoding="utf-8"?>
<appwidget-provider xmlns:android="http://schemas.android.com/apk/res/android"
    android:minWidth="250dp" android:minHeight="180dp"
    android:targetCellWidth="4" android:targetCellHeight="3"
    android:minResizeWidth="180dp" android:minResizeHeight="110dp"
    android:resizeMode="horizontal|vertical" android:widgetCategory="home_screen"
    android:updatePeriodMillis="1800000"
    android:initialLayout="@layout/widget" android:previewLayout="@layout/widget"
    android:description="@string/w_desc" />
''')
escribir(os.path.join(RES, 'values', 'widget.xml'), '''<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="w_desc">Tu agenda de los próximos días y las tareas pendientes</string>
    <color name="w_fondo">#FFFFFFFF</color>
    <color name="w_texto">#FF1F1B2E</color>
    <color name="w_suave">#FF77748A</color>
    <color name="w_dia">#FF5B4BDB</color>
    <color name="w_dia_fondo">#FFF1EFFC</color>
</resources>
''')
escribir(os.path.join(RES, 'values-night', 'widget.xml'), '''<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="w_fondo">#FF1C1A27</color>
    <color name="w_texto">#FFECEAF5</color>
    <color name="w_suave">#FF9C99B0</color>
    <color name="w_dia">#FFB7ACFF</color>
    <color name="w_dia_fondo">#FF272438</color>
</resources>
''')
escribir(os.path.join(RES, 'drawable', 'w_fondo.xml'), '''<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android">
    <solid android:color="@color/w_fondo" />
    <corners android:radius="20dp" />
</shape>
''')
escribir(os.path.join(RES, 'drawable', 'w_cabecera.xml'), '''<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android">
    <gradient android:startColor="#FF7B61FF" android:endColor="#FF4338CA" android:angle="0" />
    <corners android:topLeftRadius="20dp" android:topRightRadius="20dp" />
</shape>
''')
# Casilla de las tareas: círculo vacío / marcado
escribir(os.path.join(RES, 'drawable', 'w_ok_no.xml'), '''<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp" android:height="24dp" android:viewportWidth="24" android:viewportHeight="24">
    <path android:strokeColor="@color/w_suave" android:strokeWidth="2" android:pathData="M3,12a9,9 0 1,0 18,0a9,9 0 1,0 -18,0z" />
</vector>
''')
escribir(os.path.join(RES, 'drawable', 'w_ok_si.xml'), '''<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp" android:height="24dp" android:viewportWidth="24" android:viewportHeight="24">
    <path android:fillColor="#FF33B679" android:pathData="M2,12a10,10 0 1,0 20,0a10,10 0 1,0 -20,0z" />
    <path android:strokeColor="#FFFFFFFF" android:strokeWidth="2.2" android:pathData="M7,12.5l3.4,3.4l6.6,-7.2" />
</vector>
''')
escribir(os.path.join(RES, 'drawable', 'w_chip.xml'), '''<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android">
    <solid android:color="#33FFFFFF" />
    <corners android:radius="99dp" />
</shape>
''')
escribir(os.path.join(RES, 'layout', 'widget.xml'), '''<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent" android:layout_height="match_parent"
    android:orientation="vertical" android:background="@drawable/w_fondo">
    <LinearLayout android:id="@+id/w_cabecera"
        android:layout_width="match_parent" android:layout_height="wrap_content"
        android:orientation="horizontal" android:gravity="center_vertical"
        android:background="@drawable/w_cabecera" android:paddingStart="14dp" android:paddingEnd="6dp"
        android:paddingTop="8dp" android:paddingBottom="8dp">
        <TextView android:layout_width="wrap_content" android:layout_height="wrap_content"
            android:text="Agenda" android:textColor="#FFFFFFFF" android:textSize="16sp" android:textStyle="bold" />
        <TextView android:id="@+id/w_pendientes"
            android:layout_width="0dp" android:layout_height="wrap_content" android:layout_weight="1"
            android:paddingStart="10dp" android:paddingEnd="6dp" android:paddingTop="6dp" android:paddingBottom="6dp"
            android:text="" android:textColor="#FFFFFFFF" android:textSize="13sp"
            android:maxLines="1" android:ellipsize="end" />
        <TextView android:id="@+id/w_nuevo"
            android:layout_width="40dp" android:layout_height="34dp" android:gravity="center"
            android:background="@drawable/w_chip" android:text="+" android:textColor="#FFFFFFFF"
            android:textSize="22sp" android:contentDescription="Crear" />
    </LinearLayout>
    <FrameLayout android:layout_width="match_parent" android:layout_height="0dp" android:layout_weight="1">
        <ListView android:id="@+id/w_lista"
            android:layout_width="match_parent" android:layout_height="match_parent"
            android:divider="@null" android:dividerHeight="0dp" android:paddingBottom="6dp"
            android:clipToPadding="false" android:scrollbars="none" />
        <TextView android:id="@+id/w_vacio"
            android:layout_width="match_parent" android:layout_height="match_parent" android:gravity="center"
            android:padding="16dp" android:text="Nada en los próximos días. Abre la app para que se actualice."
            android:textColor="@color/w_suave" android:textSize="13sp" />
    </FrameLayout>
</LinearLayout>
''')
escribir(os.path.join(RES, 'layout', 'widget_dia.xml'), '''<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android" android:id="@+id/w_dia_raiz"
    android:layout_width="match_parent" android:layout_height="wrap_content"
    android:background="@color/w_dia_fondo" android:paddingStart="14dp" android:paddingEnd="14dp"
    android:paddingTop="5dp" android:paddingBottom="5dp">
    <TextView android:id="@+id/w_dia_txt"
        android:layout_width="match_parent" android:layout_height="wrap_content"
        android:textColor="@color/w_dia" android:textSize="12sp" android:textStyle="bold" />
</LinearLayout>
''')
escribir(os.path.join(RES, 'layout', 'widget_fila.xml'), '''<?xml version="1.0" encoding="utf-8"?>
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android" android:id="@+id/w_fila"
    android:layout_width="match_parent" android:layout_height="wrap_content"
    android:orientation="horizontal" android:paddingStart="10dp" android:paddingEnd="12dp"
    android:paddingTop="6dp" android:paddingBottom="6dp">
    <TextView android:id="@+id/w_hora"
        android:layout_width="52dp" android:layout_height="wrap_content" android:gravity="end"
        android:textColor="@color/w_suave" android:textSize="11.5sp" android:maxLines="2" />
    <ImageView android:id="@+id/w_barra"
        android:layout_width="4dp" android:layout_height="match_parent"
        android:layout_marginStart="8dp" android:layout_marginEnd="8dp" android:importantForAccessibility="no" />
    <LinearLayout android:layout_width="0dp" android:layout_height="wrap_content" android:layout_weight="1"
        android:orientation="vertical">
        <TextView android:id="@+id/w_tit"
            android:layout_width="match_parent" android:layout_height="wrap_content"
            android:textColor="@color/w_texto" android:textSize="14sp" android:maxLines="2" android:ellipsize="end" />
        <TextView android:id="@+id/w_meta"
            android:layout_width="match_parent" android:layout_height="wrap_content"
            android:textColor="@color/w_suave" android:textSize="11.5sp" android:maxLines="1" android:ellipsize="end" />
    </LinearLayout>
    <ImageView android:id="@+id/w_ok"
        android:layout_width="44dp" android:layout_height="40dp" android:layout_gravity="center_vertical"
        android:paddingStart="12dp" android:paddingEnd="8dp" android:scaleType="fitCenter" />
</LinearLayout>
''')

# ---------------- Icono de la app (adaptable, dibujado como vector) ----------------


def rect(x, y, w, h, r=0):
    """Rectángulo (con esquinas redondeadas) como trazado de VectorDrawable"""
    if not r:
        return f'M{x},{y}h{w}v{h}h{-w}z'
    return (f'M{x + r},{y}h{w - 2 * r}a{r},{r} 0 0 1 {r},{r}v{h - 2 * r}a{r},{r} 0 0 1 {-r},{r}'
            f'h{-(w - 2 * r)}a{r},{r} 0 0 1 {-r},{-r}v{-(h - 2 * r)}a{r},{r} 0 0 1 {r},{-r}z')


# Mismas formas que icons/icon.svg (lienzo de 512)
FORMAS = [
    ('#FFFFFFFF', rect(104, 128, 304, 272, 36)),
    ('#FFFFD166', rect(104, 128, 304, 72, 36)),
    ('#FFFFD166', rect(104, 170, 304, 30)),
    ('#FFFFFFFF', rect(160, 96, 28, 64, 14)),
    ('#FFFFFFFF', rect(324, 96, 28, 64, 14)),
    ('#FFEF476F', rect(144, 236, 64, 44, 10)),
    ('#FF06D6A0', rect(224, 236, 64, 44, 10)),
    ('#FF118AB2', rect(304, 236, 64, 44, 10)),
    ('#FFC9C3F5', rect(144, 300, 64, 44, 10)),
    ('#FF7B61FF', rect(224, 300, 144, 44, 10)),
]
# El dibujo (x 104–408, y 96–400) cabe en la zona segura del icono adaptable (66 de 108 dp)
ESCALA = 0.165
DX, DY = 54 - 256 * ESCALA, 54 - 248 * ESCALA
caminos = '\n'.join(f'        <path android:fillColor="{c}" android:pathData="{d}" />' for c, d in FORMAS)
escribir(os.path.join(RES, 'drawable', 'ic_cal_frente.xml'), f'''<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp" android:height="108dp" android:viewportWidth="108" android:viewportHeight="108">
    <group android:scaleX="{ESCALA}" android:scaleY="{ESCALA}" android:translateX="{DX:.2f}" android:translateY="{DY:.2f}">
{caminos}
    </group>
</vector>
''')
escribir(os.path.join(RES, 'drawable', 'ic_cal_fondo.xml'), '''<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android" xmlns:aapt="http://schemas.android.com/aapt"
    android:width="108dp" android:height="108dp" android:viewportWidth="108" android:viewportHeight="108">
    <path android:pathData="M0,0h108v108h-108z">
        <aapt:attr name="android:fillColor">
            <gradient android:type="linear" android:startX="0" android:startY="0" android:endX="108" android:endY="108">
                <item android:offset="0" android:color="#FF7B61FF" />
                <item android:offset="1" android:color="#FF4338CA" />
            </gradient>
        </aapt:attr>
    </path>
</vector>
''')
adaptable = '''<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@drawable/ic_cal_fondo" />
    <foreground android:drawable="@drawable/ic_cal_frente" />
</adaptive-icon>
'''
for nombre in ('ic_launcher.xml', 'ic_launcher_round.xml'):
    escribir(os.path.join(RES, 'mipmap-anydpi-v26', nombre), adaptable)

# Icono de la barra de notificaciones (blanco: Android solo usa la silueta)
celdas = ''.join(rect(x, y, 3, 2.5, 0.5) for y in (11, 15) for x in (6.5, 10.5, 14.5))
escribir(os.path.join(RES, 'drawable', 'ic_stat_cal.xml'), f'''<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp" android:height="24dp" android:viewportWidth="24" android:viewportHeight="24">
    <path android:fillColor="#FFFFFFFF" android:fillType="evenOdd" android:pathData="{rect(3, 4, 18, 17, 2)}{rect(5, 9, 14, 10)}" />
    <path android:fillColor="#FFFFFFFF" android:pathData="{rect(7, 2, 2, 5, 1)}{rect(15, 2, 2, 5, 1)}{celdas}" />
</vector>
''')

# Pantalla de carga: fondo morado con el calendario (en lugar del logo de Capacitor)
for png in glob.glob(os.path.join(RES, 'drawable*', 'splash.png')):
    os.remove(png)
escribir(os.path.join(RES, 'drawable', 'splash.xml'), '''<?xml version="1.0" encoding="utf-8"?>
<layer-list xmlns:android="http://schemas.android.com/apk/res/android">
    <item android:drawable="@drawable/ic_cal_fondo" />
    <item android:drawable="@drawable/ic_cal_frente" android:gravity="center" android:width="200dp" android:height="200dp" />
</layer-list>
''')

# ---------------- Tema: sin dibujar bajo la barra de estado (Android 15) ----------------

estilos = os.path.join(RES, 'values', 'styles.xml')
for estilo in ('AppTheme.NoActionBar', 'AppTheme.NoActionBarLaunch'):
    cambiar(estilos, r'(<style name="' + re.escape(estilo) + r'"[^>]*>)',
            r'\1\n        <item name="android:windowOptOutEdgeToEdgeEnforcement">true</item>'
            r'\n        <item name="android:statusBarColor">#FF4338CA</item>')

# ---------------- Sonidos (generados aquí; las alarmas Android las repite sin parar) ----------------
# al_* = alarmas, av_* = avisos con sonido. Los nombres coinciden con Sonidos.ALARMAS / Sonidos.AVISOS.

HZ = 22050


class Pista:
    def __init__(self):
        self.m = []

    def pitido(self, f, seg, armonicos=(1, 0.3, 0.15)):
        """Tono sostenido con armónicos impares (se oye mucho más en el altavoz de un móvil que un seno puro)"""
        n, fundido = int(seg * HZ), int(0.005 * HZ)
        for i in range(n):
            t = i / HZ
            env = min(1, i / fundido, (n - i) / fundido)
            self.m.append(env * sum(a * math.sin(2 * math.pi * f * (2 * k + 1) * t) for k, a in enumerate(armonicos)))

    def campana(self, f, seg, parciales=((1, 1), (2, 0.5), (2.76, 0.35), (5.4, 0.15)), caida=4.0):
        """Golpe de campana: varios parciales que se apagan poco a poco"""
        n, ataque = int(seg * HZ), int(0.004 * HZ)
        for i in range(n):
            t = i / HZ
            env = min(1, i / ataque, (n - i) / ataque) * math.exp(-caida * t / seg * 2)
            self.m.append(env * sum(a * math.exp(-p * t) * math.sin(2 * math.pi * f * p * t) for p, a in parciales))

    def barrido(self, f0, f1, seg):
        """Sirena: frecuencia que sube (o baja) sin saltos"""
        n, fase = int(seg * HZ), 0.0
        for i in range(n):
            f = f0 + (f1 - f0) * i / n
            fase += 2 * math.pi * f / HZ
            self.m.append(math.sin(fase) + 0.25 * math.sin(3 * fase))

    def silencio(self, seg):
        self.m.extend([0.0] * int(seg * HZ))

    def guardar(self, nombre, pico=0.95):
        # Normalizado: todos los sonidos igual de fuertes (el volumen lo pone el ajuste de la app)
        mx = max(abs(s) for s in self.m) or 1
        os.makedirs(os.path.join(RES, 'raw'), exist_ok=True)
        with wave.open(os.path.join(RES, 'raw', nombre + '.wav'), 'wb') as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(HZ)
            w.writeframes(b''.join(struct.pack('<h', int(s / mx * pico * 32767)) for s in self.m))


p = Pista()  # Despertador digital: cuatro pitidos agudos y pausa
for _ in range(2):
    for _ in range(4):
        p.pitido(2400, 0.07, (1, 0.45, 0.25))
        p.silencio(0.06)
    p.silencio(0.45)
p.guardar('al_digital')

p = Pista()  # Pitidos en dos tonos
for _ in range(2):
    for _ in range(4):
        p.pitido(988, 0.14)
        p.silencio(0.04)
        p.pitido(1319, 0.14)
        p.silencio(0.04)
    p.silencio(0.5)
p.guardar('al_clasica')

p = Pista()  # Sirena
for _ in range(2):
    p.barrido(750, 1700, 0.6)
    p.barrido(1700, 750, 0.6)
p.guardar('al_sirena')

p = Pista()  # Campanas
for f in (1568, 1319, 1568, 1319):
    p.campana(f, 0.6, caida=0.7)
p.silencio(0.3)
p.guardar('al_campana')

p = Pista()  # Melodía suave (arpegio)
for f in (1047, 1319, 1568, 2093):
    p.campana(f, 0.28, parciales=((1, 1), (2, 0.3)), caida=1.2)
p.silencio(0.8)
p.guardar('al_suave')

p = Pista()  # Ding
p.campana(1568, 0.9, caida=1.2)
p.guardar('av_ding')

p = Pista()  # Dos notas
p.campana(1319, 0.3, parciales=((1, 1), (2, 0.4)), caida=1.0)
p.campana(1760, 0.6, parciales=((1, 1), (2, 0.4)), caida=2.0)
p.guardar('av_doble')

p = Pista()  # Campanita
p.campana(2093, 1.2, caida=1.5)
p.guardar('av_campana')

# ---------------- Versión y Android mínimo ----------------

cambiar(os.path.join(AQUI, 'android', 'variables.gradle'), r'minSdkVersion\s*=\s*\d+', 'minSdkVersion = 26')
gradle = os.path.join(APP, 'build.gradle')
cambiar(gradle, r'versionCode\s+\d+', f'versionCode {BUILD}')
cambiar(gradle, r'versionName\s+"[^"]*"', f'versionName "1.{BUILD}"')

# Firma: siempre con la misma llave (si cambia, Android no deja actualizar encima).
# Se compila la versión «release» (la de pruebas, «debug», despierta más sospechas en Play Protect),
# firmada con la misma llave que las anteriores, así que se instala encima sin perder nada.
llave = os.environ.get('KEYSTORE_FILE')
if llave:
    datos = f'''storeFile file({json.dumps(llave)})
            storePassword "android"
            keyAlias "androiddebugkey"
            keyPassword "android"'''
    cambiar(gradle, r'release\s*\{', 'release {\n            signingConfig signingConfigs.release')
    firma = f'''android {{
    signingConfigs {{
        debug {{
            {datos}
        }}
        release {{
            {datos}
        }}
    }}
    lint {{
        checkReleaseBuilds false
        abortOnError false
    }}'''
    cambiar(gradle, r'android\s*\{', firma.replace('\\', '\\\\'))

print('Proyecto Android adaptado (versión', BUILD, ')')
