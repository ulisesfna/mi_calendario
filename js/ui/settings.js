// Ajustes: apariencia, avisos, periodos festivos y copias de seguridad.
import * as store from '../store.js';
import { LEVELS, SOUNDS, playSound, requestPermission, test as testLevel, upcoming, describeReminder } from '../notify.js';
import { exportICS } from '../ics.js';
import { openModal, toast, confirmDialog, ctx } from './dom.js';
import { remindersHTML, wireReminders } from './reminders-ui.js';
import { settingsHTML as syncSettingsHTML, wireSettings as wireSyncSettings } from './syncui.js';
import { getStatus as syncStatus } from '../sync.js';
import * as push from '../push.js';
import * as native from '../native.js';

const when = (t) => new Date(t).toLocaleString('es-ES', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** App de Android: estado de las alarmas del móvil y de los permisos que necesitan */
function nativeHTML() {
  const st = native.state() ?? {};
  const ok = (v) => (v ? '✅' : '❌');
  const xiaomi = /xiaomi|redmi|poco/i.test(st.fabricante ?? '');
  return `<div class="push-box" data-native>
    <div class="field">📲 Alarmas del móvil (suenan con la app cerrada)</div>
    <p class="small">${st.programados ?? 0} avisos programados (45 días)${st.siguiente ? ` · el siguiente: ${esc(when(st.siguiente))}` : ''}</p>
    ${st.error ? `<p class="error-box small">${esc(st.error)}</p>` : ''}
    <div class="diag">
      <div class="diag-row ${st.notificaciones ? 'ok' : 'bad'}"><span class="diag-i">${ok(st.notificaciones)}</span><div><b>Notificaciones permitidas</b>
        ${st.notificaciones ? '' : '<div><button type="button" class="btn small primary" data-native-act="perm">Permitir</button></div>'}</div></div>
      <div class="diag-row ${st.exactas ? 'ok' : 'bad'}"><span class="diag-i">${ok(st.exactas)}</span><div><b>Alarmas a la hora exacta</b>
        ${st.exactas ? '' : '<div class="small">Sin este permiso, Android puede retrasar los avisos unos minutos.</div><div><button type="button" class="btn small primary" data-native-act="exactas">Permitir «Alarmas y recordatorios»</button></div>'}</div></div>
      <div class="diag-row ${st.bateria ? 'ok' : 'info'}"><span class="diag-i">${st.bateria ? '✅' : 'ℹ️'}</span><div><b>Sin restricciones de batería</b>
        ${st.bateria ? '' : '<div class="small">Recomendado: así el ahorro de batería no retrasa ni bloquea las alarmas.</div><div><button type="button" class="btn small" data-native-act="bateria">Quitar restricción</button></div>'}</div></div>
      ${xiaomi ? `<div class="diag-row info"><span class="diag-i">ℹ️</span><div><b>Xiaomi: activa «Inicio automático»</b>
        <div class="small">Sin él, tras reiniciar el móvil las alarmas no vuelven hasta que abras la app. En la ficha de la app: <b>Inicio automático</b> → activado, y <b>Ahorro de batería</b> → <b>Sin restricciones</b>.</div>
        <div><button type="button" class="btn small" data-native-act="app">Abrir la ficha de la app</button></div></div></div>` : ''}
    </div>
    <div class="row wrap">
      <button type="button" class="btn small" data-native-act="test-closed">Probar con la app cerrada (alarma en 1 min)</button>
      <button type="button" class="btn small" data-native-act="resched">Volver a programar</button>
      <button type="button" class="btn small" data-native-act="channels">Sonidos de Android</button>
    </div>
  </div>`;
}

/** Notificación normal unos minutos antes de cada alarma, para que no pille por sorpresa */
function headsUpHTML(s) {
  const v = s.alarmHeadsUp ?? 30;
  return `<label class="field">Avisar antes de cada alarma<select class="input" name="alarmHeadsUp">
    ${[[0, 'No'], [10, '10 min antes'], [15, '15 min antes'], [30, '30 min antes'], [60, '1 h antes'], [120, '2 h antes']]
      .map(([m, l]) => `<option value="${m}" ${v === m ? 'selected' : ''}>${l}</option>`).join('')}
  </select></label>`;
}

/** Repaso de la noche: a qué hora y cómo avisa */
function reviewHTML(s) {
  const on = s.reviewOn !== false;
  return `<div class="field">🌙 Repaso de la noche: lo que hay mañana y lo que ha quedado sin hacer</div>
    <div class="row wrap center"><label class="check"><input type="checkbox" name="reviewOn" ${on ? 'checked' : ''}> Avisar cada noche</label>
      ${on ? `<label class="field">Hora<input type="time" class="input" name="reviewTime" value="${esc(s.reviewTime)}"></label>
      <label class="field">Aviso<select class="input" name="reviewLevel">${['visual', 'vibrate', 'sound'].map((k) => `<option value="${k}" ${s.reviewLevel === k ? 'selected' : ''}>${LEVELS[k].icon} ${LEVELS[k].short}</option>`).join('')}</select></label>` : ''}
      <button type="button" class="btn small ${on ? 'self-end' : ''}" data-act="review">Ver el repaso de hoy</button></div>`;
}

/** App de Android: sonido y volumen de las alarmas y de los avisos con sonido, y por qué algo podría no sonar */
function nativeSoundHTML() {
  const st = native.state() ?? {};
  const s = st.sonido;
  if (!s) return '<p class="muted small">Cargando los sonidos…</p>';
  const options = (map, cur, name) => `${Object.entries(map).map(([k, l]) => `<option value="${k}" ${cur === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}
    ${cur === 'movil' ? `<option value="movil" selected>📱 ${esc(name || 'Tono del móvil')}</option>` : ''}
    <option value="pick">📱 Elegir un tono del móvil…</option>`;
  const problems = native.soundProblems(st);
  const problemsHTML = (level) => problems.filter((p) => p.level === level).map((p) => `<div class="diag-row bad"><span class="diag-i">⚠️</span><div class="small">${esc(p.text)}
    ${p.act ? `<div><button type="button" class="btn small" data-native-act="${p.act}">Abrir los ajustes de Android</button></div>` : ''}</div></div>`).join('');
  const listenBtn = (tipo) => `<button type="button" class="btn self-end" data-ns-listen="${tipo}">${st.escuchando ? '■ Parar' : '▶ Escuchar'}</button>`;
  const slider = (name, v) => `<label class="field">Volumen: <b data-ns-out="${name}">${v} %</b><input type="range" min="10" max="100" step="5" data-ns="${name}" value="${v}"></label>`;
  return `<div class="push-box" data-native-sound>
    <div class="field">⏰ Alarmas y 🚨 alarmas persistentes</div>
    <div class="row wrap"><label class="field grow">Sonido<select class="input" data-ns="alarma">${options(native.ALARM_SOUNDS, s.alarma, s.alarmaNombre)}</select></label>${listenBtn('alarma')}</div>
    <label class="check"><input type="checkbox" data-ns="ownAlarm" ${s.volAlarma >= 0 ? 'checked' : ''}> Volumen propio (si no, el volumen de alarma del móvil)</label>
    ${s.volAlarma >= 0 ? slider('volAlarma', s.volAlarma) : ''}
    ${problemsHTML('alarm')}
    <div class="field">🔔 Avisos con sonido</div>
    <div class="row wrap"><label class="field grow">Sonido<select class="input" data-ns="aviso">${options(native.NOTIF_SOUNDS, s.aviso, s.avisoNombre)}</select></label>${listenBtn('aviso')}</div>
    <label class="check"><input type="checkbox" data-ns="avisoFuerte" ${s.avisoFuerte ? 'checked' : ''}> Que suenen aunque el móvil esté en silencio o en vibración</label>
    ${s.avisoFuerte ? slider('volAviso', s.volAviso) : '<div class="muted small">Sin marcar, suenan con el volumen de notificaciones y respetan el modo silencio/vibración del móvil.</div>'}
    ${problemsHTML('sound')}
    <p class="muted small">Con volumen propio, la app pone el volumen de alarma del móvil a ese nivel mientras suena y después lo deja como estaba.</p>
  </div>`;
}

/** Enlace al APK (solo en el navegador de un Android, si la app está publicada en GitHub Pages) */
function apkLink() {
  const m = location.hostname.match(/^([^.]+)\.github\.io$/);
  const repo = location.pathname.split('/').filter(Boolean)[0];
  return m && repo ? `https://github.com/${m[1]}/${repo}/releases/latest/download/Calendario.apk` : null;
}

/** Avisos con la app cerrada (Web Push con el servidor de avisos) */
function pushHTML() {
  if (native.isNative) return nativeHTML();
  const p = push.status();
  if (!p.supported) return '<p class="muted small">Este navegador no admite avisos con la app cerrada.</p>';
  const when = p.lastUpload ? new Date(p.lastUpload).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' }) : '—';
  return `<div class="push-box" data-push>
    <div class="field">📲 Avisos con la app cerrada</div>
    ${p.enabled
      ? `<p class="small">✅ Activados en este dispositivo · ${p.count} avisos programados (30 días) · actualizado ${esc(when)}</p>
         ${p.error ? `<p class="error-box small">${esc(p.error)}</p>` : ''}
         <div class="row wrap">
           <button type="button" class="btn small" data-push-act="test">Enviar prueba (llega en 1–2 min)</button>
           <button type="button" class="btn small" data-push-act="upload">Actualizar ahora</button>
           <button type="button" class="btn small danger" data-push-act="disable">Desactivar</button>
         </div>
         <div class="row wrap">
           <button type="button" class="btn small" data-push-act="diagnose">🩺 Diagnóstico</button>
           <button type="button" class="btn small" data-push-act="local">Notificación ahora (sin servidor)</button>
         </div>`
      : `<p class="muted small">Necesita el servidor de avisos gratuito (README → «Avisos con la app cerrada»). Solo guarda horas y textos cifrados.</p>
         <div class="row"><input class="input grow" name="pushUrl" placeholder="https://calendario-avisos.TU-USUARIO.workers.dev" value="${esc(p.url)}">
         <button type="button" class="btn primary" data-push-act="enable">Activar</button></div>
         ${p.error ? `<p class="error-box small">${esc(p.error)}</p>` : ''}
         <div class="row wrap">
           <button type="button" class="btn small" data-push-act="diagnose">🩺 Diagnóstico</button>
           <button type="button" class="btn small" data-push-act="local">Notificación ahora (sin servidor)</button>
         </div>`}
  </div>`;
}

/** Instalar como aplicación (Android/escritorio: botón; iPhone: instrucciones) */
function installHTML() {
  if (native.isNative) return '';
  const apk = apkLink();
  const apkHTML = apk ? `<p class="small"><b>Android:</b> mejor la app propia (APK), con alarmas de verdad que suenan aunque no haya internet:
      <a href="${esc(apk)}">descargar Calendario.apk</a>. Si ya la tienes, desinstala esta versión web del móvil para no recibir los avisos dos veces.</p>` : '';
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (standalone) return apkHTML && /android/i.test(navigator.userAgent) ? `<fieldset class="box"><legend>📱 App para Android</legend>${apkHTML}</fieldset>` : '';
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  return `<fieldset class="box"><legend>📲 Instalar como aplicación</legend>
    ${apkHTML}
    ${ctx.canInstall ? '<button type="button" class="btn primary" data-install>Instalar en este dispositivo</button>'
      : ios ? '<p class="small">En Safari: botón <b>Compartir</b> → <b>Añadir a pantalla de inicio</b>.</p>'
      : '<p class="small">Como aplicación web, en Chrome: menú <b>⋮</b> → <b>Instalar aplicación</b> o <b>Añadir a pantalla de inicio</b>. Tiene que abrirse desde una dirección <code>https://</code> (por ejemplo GitHub Pages).</p>'}
  </fieldset>`;
}

/** Versión de la app de Android y botón para buscar una nueva */
function versionHTML() {
  if (!native.isNative) return '';
  const b = native.buildInfoSync();
  const v = b?.web || b?.build;
  // Si la app web se actualizó sola, también la versión del APK instalado
  const apk = b?.self && b.web && b.web !== b.build ? ` · app instalada: ${b.build}` : '';
  return `<fieldset class="box"><legend>📱 Versión de la app</legend>
    <div class="row wrap center"><span class="small">${v ? `Versión ${v}${b.date ? ` (${esc(b.date)})` : ''}${apk}` : 'Versión de desarrollo'}</span>
    <button type="button" class="btn small" data-native-act="update">Buscar actualización</button></div>
    ${b?.self ? '<p class="muted small">Las novedades se descargan solas al abrir la app. Solo cuando cambia la parte de Android hay que instalarla (desde aquí, sin pasar por el navegador).</p>' : ''}
  </fieldset>`;
}
import { download, esc, fmtDate, fmtTime, parseLocal, readFileText, uid, dateKey } from '../util.js';

export function openSettings() {
  openModal({
    title: 'Ajustes',
    wide: true,
    build(body, close) {
      const render = () => {
        const s = store.get().settings;
        const perm = 'Notification' in window ? Notification.permission : 'unsupported';
        const permTxt = { granted: '✅ Permitidas', denied: '⛔ Bloqueadas (cámbialo en los permisos del navegador)', default: '⚠️ Aún sin permiso', unsupported: '❌ Este navegador no las soporta' }[perm];
        const next = upcoming(72).slice(0, 12);
        body.innerHTML = `<div class="settings">
          ${syncSettingsHTML()}
          ${installHTML()}
          <fieldset class="box"><legend>🔔 Avisos</legend>
            ${native.isNative ? '' : `<div class="row wrap center">Notificaciones del sistema: <b>${permTxt}</b>
              ${perm === 'default' ? '<button class="btn primary small" data-act="perm">Permitir notificaciones</button>' : ''}</div>`}
            ${pushHTML()}
            <div class="muted small">Prueba cada intensidad:</div>
            <div class="chips">${Object.entries(LEVELS).map(([k, l]) => `<button class="chipbtn" data-test="${k}">${l.icon} ${l.short}</button>`).join('')}</div>
            ${native.isNative ? `${nativeSoundHTML()}
            <div class="row wrap">
              <label class="field">Repetir la persistente cada (min)<input type="number" min="1" max="60" class="input num" name="persistentRepeatMin" value="${s.persistentRepeatMin}"></label>${headsUpHTML(s)}
            </div>` : `<div class="row wrap">
              <label class="field">Sonido de alarma<select class="input" name="alarmSound">${Object.entries(SOUNDS).map(([k, l]) => `<option value="${k}" ${s.alarmSound === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
              <button class="btn self-end" data-act="play">▶ Escuchar</button>
              <label class="field">Volumen<input type="range" min="0" max="1" step="0.05" name="alarmVolume" value="${s.alarmVolume}"></label>
              <label class="field">Repetir la persistente cada (min)<input type="number" min="1" max="60" class="input num" name="persistentRepeatMin" value="${s.persistentRepeatMin}"></label>${headsUpHTML(s)}
            </div>
            <details><summary>Patrones de vibración (ms vibrando, pausa, vibrando…)</summary>
              ${['vibrate', 'sound', 'alarm', 'persistent'].map((k) => `<label class="field">${LEVELS[k].icon} ${LEVELS[k].short}<input class="input" data-vib="${k}" value="${(s.vibration[k] ?? []).join(', ')}"></label>`).join('')}
            </details>`}
            <div class="field">Avisos por defecto (para categorías sin avisos propios)</div>
            <div data-defrem>${remindersHTML(s.defaultReminders)}</div>
            <div class="field">✅ Avisos de las tareas (por defecto, a la hora en que empiezan)</div>
            <div data-taskrem>${remindersHTML(s.taskReminders)}</div>
            <div class="field">🗺️ Avisos de los plannings (por defecto, al acabar cada sesión)</div>
            <div data-planrem>${remindersHTML(s.planReminders)}</div>
            <div class="field">📝 Avisos de los exámenes (se aplican solos a los exámenes importados o marcados como examen)</div>
            <div data-examrem>${remindersHTML(s.examReminders)}</div>
            ${reviewHTML(s)}
            <details><summary>Próximos avisos (72 h): ${next.length}</summary>
              ${next.map((d) => `<div class="small">${fmtDate(new Date(d.at))} ${fmtTime(new Date(d.at))} — ${esc(d.inst.title)} <span class="muted">(${esc(describeReminder(d.r))})</span></div>`).join('') || '<div class="muted small">Ninguno.</div>'}
            </details>
            ${native.isNative
              ? `<p class="muted small">Las alarmas suenan aunque el móvil esté en silencio: la normal durante 3 minutos y la persistente
                 hasta que pulses «Parar» (se repite cada pocos minutos). Los avisos 🔔 suenan una vez y 📳 solo vibran.</p>`
              : `<p class="muted small">Con la app abierta, cada nivel suena y vibra como lo has configurado. Con la app cerrada (avisos del
                 servidor), Android usa el sonido y la vibración de las notificaciones de Chrome; las alarmas quedan fijas en pantalla y
                 las persistentes se repiten cada pocos minutos hasta que las pares.</p>`}
          </fieldset>
          ${versionHTML()}

          <fieldset class="box"><legend>🎨 Apariencia</legend>
            <div class="row wrap">
              <label class="field">Tema<select class="input" name="theme">
                <option value="auto" ${s.theme === 'auto' ? 'selected' : ''}>Automático</option>
                <option value="light" ${s.theme === 'light' ? 'selected' : ''}>Claro</option>
                <option value="dark" ${s.theme === 'dark' ? 'selected' : ''}>Oscuro</option></select></label>
              <label class="field">Estilo de eventos<select class="input" name="eventStyle">
                <option value="solid" ${s.eventStyle === 'solid' ? 'selected' : ''}>Color sólido</option>
                <option value="soft" ${s.eventStyle === 'soft' ? 'selected' : ''}>Suave (fondo claro)</option></select></label>
              <label class="field">Texto en la vista mes<select class="input" name="monthText">
                <option value="full" ${s.monthText === 'full' ? 'selected' : ''}>Hora y título</option>
                <option value="short" ${s.monthText === 'short' ? 'selected' : ''}>Solo título</option>
                <option value="color" ${s.monthText === 'color' ? 'selected' : ''}>Solo color</option></select></label>
              <label class="field">La semana empieza<select class="input" name="weekStart">
                <option value="1" ${s.weekStart === 1 ? 'selected' : ''}>Lunes</option>
                <option value="0" ${s.weekStart === 0 ? 'selected' : ''}>Domingo</option></select></label>
              <label class="field">Vista inicial<select class="input" name="defaultView">
                ${[['day', 'Día'], ['3day', '3 días'], ['week', 'Semana'], ['month', 'Mes'], ['agenda', 'Agenda'], ['planning', 'Planning']].map(([v, l]) => `<option value="${v}" ${s.defaultView === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
            </div>
            <div class="row wrap">
              <label class="field">Primera hora visible<input type="number" min="0" max="23" class="input num" name="dayStart" value="${s.dayStart}"></label>
              <label class="field">Última hora visible<input type="number" min="1" max="24" class="input num" name="dayEnd" value="${s.dayEnd}"></label>
              <label class="field">Ir a las (al abrir)<input type="number" min="0" max="23" class="input num" name="scrollTo" value="${s.scrollTo}"></label>
              <label class="field">Altura de cada hora (px)<input type="range" min="28" max="120" name="hourHeight" value="${s.hourHeight}"></label>
              <label class="field">Duración por defecto (min)<input type="number" min="5" step="5" class="input num" name="defaultDuration" value="${s.defaultDuration}"></label>
            </div>
          </fieldset>

          <fieldset class="box"><legend>🏖️ Periodos festivos / sin clases</legend>
            <p class="muted small">Las categorías con «Respetar periodos festivos» no se repiten en estas fechas (vacaciones de Navidad, Semana Santa, exámenes…).</p>
            <div class="tags">${(s.holidays ?? []).map((h, i) => `<span class="tag">${esc(h.label || 'Festivo')}: ${fmtDate(parseLocal(h.from))}${h.to !== h.from ? ' → ' + fmtDate(parseLocal(h.to)) : ''} <button data-del-hol="${i}">✕</button></span>`).join('') || '<span class="muted small">Ninguno.</span>'}</div>
            <div class="row wrap"><input class="input" name="holLabel" placeholder="Nombre (p. ej. Navidad)"><input type="date" class="input" name="holFrom"> → <input type="date" class="input" name="holTo"><button class="btn small" data-act="add-hol">Añadir</button></div>
          </fieldset>

          <fieldset class="box"><legend>💾 Datos</legend>
            <p class="muted small">Todo se guarda en este dispositivo. Haz copias para pasarlas a otro (móvil ↔ ordenador).</p>
            <div class="row wrap">
              <button class="btn" data-act="export-json">⬇ Copia de seguridad (.json)</button>
              <label class="btn">⬆ Restaurar copia<input type="file" accept=".json,application/json" hidden data-import-json></label>
              <button class="btn" data-act="export-ics">⬇ Exportar a .ics (Google Calendar)</button>
              <button class="btn danger" data-act="wipe">Borrar todo</button>
            </div>
          </fieldset>
        </div>`;
      };

      const set = (k, v) => store.quiet((st) => (st.settings[k] = v), true);
      wireSyncSettings(body, render);
      if (native.isNative) {
        // Estado real de los permisos (puede haber cambiado en los ajustes de Android)
        Promise.all([native.refreshState(), native.getBuildInfo()]).then(render);
        const onVisible = () => {
          if (!body.isConnected) return document.removeEventListener('visibilitychange', onVisible);
          if (document.visibilityState === 'visible') native.refreshState().then(render);
        };
        document.addEventListener('visibilitychange', onVisible);
        body.addEventListener('click', async (e) => {
          const act = e.target.closest('[data-native-act]')?.dataset.nativeAct;
          if (!act) return;
          try {
            if (act === 'perm') await native.requestPermission();
            else if (act === 'exactas' || act === 'bateria' || act === 'app') await native.openSettings(act);
            else if (act === 'channels') await native.openSettings('avisos');
            else if (act === 'resched') {
              const r = await native.reschedule();
              toast(r?.error ?? `${r?.programados ?? 0} avisos programados en el móvil`);
            } else if (act === 'test-closed') {
              await native.test('alarm', 60);
              toast('Alarma de prueba dentro de 1 minuto: cierra la app y bloquea el móvil', { timeout: 8000 });
            } else if (act === 'update') {
              const u = await native.checkUpdate();
              if (!u) toast('Ya tienes la última versión');
              else if (u.kind === 'web') {
                // Solo la app web: se descarga y la app se recarga con ella (sin instalar nada)
                toast(`Actualizando a la versión ${u.version}…`, { timeout: 4000 });
                await native.applyUpdate(u, { now: true });
              } else {
                toast(`Hay una versión nueva de la app (v${u.version})`, {
                  actionLabel: 'Actualizar', timeout: 30000,
                  action: () => native.applyUpdate(u).catch((e2) => toast(e2.message ?? String(e2), { timeout: 10000 })),
                });
              }
            }
          } catch (err) {
            toast(err.message ?? String(err), { timeout: 8000 });
          }
          await native.refreshState();
          render();
        });
        // Sonido y volumen (se guardan en el móvil, no se sincronizan: cada dispositivo tiene su altavoz)
        body.addEventListener('change', async (e) => {
          const t = e.target.closest('[data-ns]');
          if (!t) return;
          const k = t.dataset.ns;
          try {
            if ((k === 'alarma' || k === 'aviso') && t.value === 'pick') await native.pickTone(k);
            else if (k === 'alarma' || k === 'aviso') await native.configureSound({ [k]: t.value });
            else if (k === 'ownAlarm') await native.configureSound({ volAlarma: t.checked ? 80 : -1 });
            else if (k === 'avisoFuerte') await native.configureSound({ avisoFuerte: t.checked });
            else await native.configureSound({ [k]: Math.round(+t.value) });
          } catch (err) {
            toast(err.message ?? String(err), { timeout: 8000 });
          }
          render();
        });
        body.addEventListener('input', (e) => {
          const t = e.target.closest('input[type=range][data-ns]');
          const out = t && body.querySelector(`[data-ns-out="${t.dataset.ns}"]`);
          if (out) out.textContent = `${t.value} %`;
        });
        let listenTimer = null;
        body.addEventListener('click', async (e) => {
          const b = e.target.closest('[data-ns-listen]');
          if (!b) return;
          try {
            await native.listen(b.dataset.nsListen);
          } catch (err) {
            toast(err.message ?? String(err), { timeout: 8000 });
          }
          await native.refreshState();
          render();
          // Al acabar la muestra, el botón vuelve a «Escuchar»
          clearTimeout(listenTimer);
          listenTimer = setTimeout(() => body.isConnected && native.refreshState().then(render), 6500);
        });
      }
      body.addEventListener('click', async (e) => {
        const act = e.target.closest('[data-push-act]')?.dataset.pushAct;
        if (!act) return;
        const btn = e.target.closest('button');
        btn.disabled = true;
        try {
          if (act === 'enable') {
            const u = body.querySelector('[name=pushUrl]')?.value.trim();
            if (!/^https:\/\/.+/.test(u ?? '')) throw new Error('Pon la dirección https:// de tu servidor de avisos');
            push.setServerUrl(u);
            await push.enable();
            toast('Avisos con la app cerrada activados');
          } else if (act === 'test') {
            await push.sendTest();
            toast('Prueba programada: cierra la app y espera 1–2 minutos', { timeout: 8000 });
          } else if (act === 'upload') {
            await push.uploadNow();
            toast(push.status().error ?? 'Avisos actualizados');
          } else if (act === 'disable') {
            await push.disable();
            toast('Avisos con la app cerrada desactivados en este dispositivo');
          } else if (act === 'local') {
            await push.localTest();
            toast('Notificación enviada: mira la barra de notificaciones');
          } else if (act === 'diagnose') {
            const list = await push.diagnose();
            btn.disabled = false;
            return openModal({
              title: '🩺 Diagnóstico de avisos',
              build(b) {
                b.innerHTML = `<div class="diag">${list.map((x) => `<div class="diag-row ${x.ok === true ? 'ok' : x.ok === false ? 'bad' : 'info'}">
                    <span class="diag-i">${x.ok === true ? '✅' : x.ok === false ? '❌' : 'ℹ️'}</span>
                    <div><b>${esc(x.label)}</b>${x.detail ? `<div class="small muted">${esc(String(x.detail))}</div>` : ''}
                    ${x.ok === false && x.hint ? `<div class="small diag-hint">👉 ${esc(x.hint)}</div>` : ''}</div></div>`).join('')}</div>
                  <p class="muted small">Haz una captura de esta pantalla si necesitas ayuda.</p>`;
              },
            });
          }
        } catch (err) {
          toast(err.message, { timeout: 8000 });
        }
        render();
      });
      body.addEventListener('click', (e) => e.target.closest('[data-install]') && ctx.promptInstall?.());

      body.addEventListener('change', async (e) => {
        const t = e.target;
        if (t.closest('[data-sync]') || t.closest('[data-push]') || t.closest('[data-native-sound]')) return;
        if (t.dataset.vib) {
          const pat = t.value.split(/[\s,;]+/).map(Number).filter((n) => n >= 0 && Number.isFinite(n));
          store.quiet((st) => (st.settings.vibration[t.dataset.vib] = pat));
          return;
        }
        if (t.matches('[data-import-json]')) {
          const f = t.files[0];
          if (!f) return;
          try {
            const data = JSON.parse(await readFileText(f));
            if (!Array.isArray(data.items) || !Array.isArray(data.categories)) throw new Error('formato');
            if (!(await confirmDialog(`Esto sustituirá tus datos por los de la copia (${data.items.length} elementos, ${data.categories.length} categorías). ¿Seguir?`, { okLabel: 'Restaurar', danger: true }))) return;
            store.replaceAll(data);
            toast('Copia restaurada', { action: ctx.undo });
            render();
          } catch {
            toast('Ese archivo no es una copia válida');
          }
          return;
        }
        const num = ['weekStart', 'dayStart', 'dayEnd', 'scrollTo', 'hourHeight', 'defaultDuration', 'persistentRepeatMin', 'alarmHeadsUp', 'alarmVolume'];
        if (!t.name || t.name.startsWith('hol')) return;
        if (t.name === 'reviewTime' && !t.value) return; // hora a medio escribir
        let v = num.includes(t.name) ? +t.value : t.type === 'checkbox' ? t.checked : t.value;
        if (t.name === 'dayEnd') v = Math.max(v, (store.get().settings.dayStart ?? 0) + 1);
        set(t.name, v);
        if (t.name === 'theme') ctx.applyTheme();
        if (t.name === 'reviewOn') render();
      });
      body.addEventListener('input', (e) => {
        if (e.target.name === 'hourHeight') set('hourHeight', +e.target.value);
      });
      // Las listas se editan en sitio; quiet() guarda y fecha el cambio para sincronizarlo
      const saveSettings = () => store.quiet(() => {});
      wireReminders(body, () => store.get().settings.defaultReminders, () => {
        saveSettings();
        render();
      }, saveSettings, '[data-defrem]');
      wireReminders(body, () => (store.get().settings.taskReminders ??= []), () => {
        saveSettings();
        render();
      }, saveSettings, '[data-taskrem]');
      wireReminders(body, () => (store.get().settings.planReminders ??= []), () => {
        saveSettings();
        render();
      }, saveSettings, '[data-planrem]');
      wireReminders(body, () => (store.get().settings.examReminders ??= []), () => {
        saveSettings();
        render();
      }, saveSettings, '[data-examrem]');

      body.addEventListener('click', async (e) => {
        const t = e.target;
        const tst = t.closest('[data-test]');
        if (tst) return testLevel(tst.dataset.test);
        const dh = t.closest('[data-del-hol]');
        if (dh) {
          store.quiet((st) => st.settings.holidays.splice(+dh.dataset.delHol, 1), true);
          return render();
        }
        const act = t.closest('[data-act]')?.dataset.act;
        switch (act) {
          case 'perm':
            await requestPermission();
            return render();
          case 'review':
            close();
            return ctx.openReview();
          case 'play':
            return playSound(store.get().settings.alarmSound);
          case 'add-hol': {
            const q = (n) => body.querySelector(`[name=${n}]`).value;
            const from = q('holFrom'), to = q('holTo') || from;
            if (!from) return toast('Indica al menos la fecha de inicio');
            store.quiet((st) => st.settings.holidays.push({ id: uid(), label: q('holLabel'), from: from < to ? from : to, to: from < to ? to : from }), true);
            return render();
          }
          case 'export-json': {
            const st = store.get();
            return download(`calendario-${dateKey(new Date())}.json`, JSON.stringify({ app: 'calendario-tareas', version: 1, categories: st.categories, items: st.items, settings: st.settings }, null, 1), 'application/json');
          }
          case 'export-ics':
            return download(`calendario-${dateKey(new Date())}.ics`, exportICS(store.get().items.filter((i) => i.start && store.inAgenda(i))), 'text/calendar');
          case 'wipe':
            if (await confirmDialog(`¿Borrar todos los eventos, tareas, plannings y categorías? (Podrás deshacerlo justo después)${syncStatus().enabled ? ' ⚠️ Con la sincronización conectada se borrarán también en tus otros dispositivos.' : ''}`, { okLabel: 'Borrar todo', danger: true })) {
              store.mutate('Borrar todo', (st) => {
                st.items = [];
                st.categories = [];
              });
              toast('Todo borrado', { action: ctx.undo });
              close();
            }
        }
      });
      render();
    },
  });
}
