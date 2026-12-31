// Repaso de la noche: qué hay mañana y qué ha quedado hoy sin hacer. Calcula los datos y el aviso;
// la pantalla está en ui/review.js. En la app de Android, el texto del aviso se vuelve a montar en el
// momento de sonar (Alarmas.java → textoRepaso), por si se ha marcado algo desde el widget.
import * as store from './store.js';
import * as engine from './engine.js';
import { lastOccurrence } from './recurrence.js';
import { addDays, dateKey, fmtDate, fmtTime, keyAddDays, parseLocal, startOfDay } from './util.js';

const AHEAD_DAYS = 14; // noches que se programan por delante (se renuevan al abrir la app)
const OLD_STEP_DAYS = 7; // los pasos sin hacer de un planning se recuerdan una semana
const OLD_TASK_DAYS = 30;
const MAX_NEXT = 4, MAX_LEFT = 3; // cuánto cabe en la notificación (MAX_LEFT, también en Alarmas.java)
const PREFIX = 'repaso|';

/** Hora del aviso en minutos, o null si está desactivado */
function reviewMinutes() {
  const s = store.get().settings;
  const m = s.reviewOn === false ? null : /^(\d{2}):(\d{2})$/.exec(s.reviewTime ?? '');
  return m ? +m[1] * 60 + +m[2] : null;
}
/** De madrugada (antes de las 5:00) todavía se repasa el día anterior */
const LATE = 5 * 60;

/** Instante en que se avisa del repaso de un día, o null */
function reviewAt(day) {
  const min = reviewMinutes();
  if (min == null) return null;
  const d = addDays(startOfDay(day), min < LATE ? 1 : 0);
  return d.setHours(Math.floor(min / 60), min % 60, 0, 0);
}

/**
 * Qué día se repasa al abrir la pantalla. `key` = el de la notificación que se ha tocado: vale si es hoy, o
 * ayer mientras no haya llegado el aviso de hoy (se mira por la mañana la notificación de anoche).
 */
export function reviewDay(key = null, now = new Date()) {
  const today = startOfDay(now), yesterday = addDays(today, -1);
  if (key === dateKey(yesterday)) {
    const at = reviewAt(today);
    if (at == null || +now < at) return yesterday;
  }
  return key !== dateKey(today) && now.getHours() * 60 + now.getMinutes() < LATE ? yesterday : today;
}

/** Día (clave) en que deberían estar hechos los pasos sin fecha de un planning: su objetivo o su última sesión */
function stepsDue(plan) {
  let last = null;
  if (plan.start) {
    const k = lastOccurrence(plan.start.slice(0, 10), plan.recurrence);
    if (!k) return plan.deadline ?? null; // se repite sin fin
    last = dateKey(engine.buildInstance(plan, plan.recurrence ? k : null).start);
  }
  return plan.deadline && (!last || plan.deadline > last) ? plan.deadline : last;
}

/**
 * Todo lo del repaso de un día:
 *  · today / older: lo que no está hecho de ese día y de antes. Cada entrada es
 *    { kind: 'task', id, inst } o { kind: 'plan', id, plan, steps } (los pasos sin hacer de un planning)
 *  · total / done: cuántas tareas y pasos tenía el día y cuántos están hechos
 *  · next: apariciones del día siguiente
 * No depende de los filtros de la vista (como los avisos), solo de que esté en la agenda.
 */
export function reviewData(day) {
  const d0 = startOfDay(day), d1 = addDays(d0, 1), d2 = addDays(d0, 2);
  const k0 = dateKey(d0), k1 = dateKey(d1);
  const today = [], older = [];
  let done = 0;

  // Tareas sin hacer cuyo momento acaba ese día o ya había acabado antes, y las «sin fin» en curso
  const seen = new Set();
  for (const inst of engine.pendingTasks(d1, { agendaOnly: true })) {
    if (inst.start >= d1) continue;
    seen.add(inst.item.id);
    const isDue = (inst.pending === 'overdue' && inst.end > d0) || (inst.item.deadline === k0 && !inst.recurring);
    (isDue ? today : older).push({ kind: 'task', id: inst.id, inst });
  }
  const oldest = keyAddDays(k0, -OLD_TASK_DAYS), oldStep = keyAddDays(k0, -OLD_STEP_DAYS);
  for (const it of store.get().items) {
    if (!store.inAgenda(it)) continue;
    // Tareas con fecha límite ese día (o ya pasada) que no estén ya por su propia fecha
    if (it.type === 'task' && it.deadline && !it.recurrence && !seen.has(it.id)) {
      if (it.done) done += it.deadline === k0 && !it.start;
      else if (it.deadline <= k0 && it.deadline >= oldest) {
        const inst = engine.findInstance(`${it.id}#deadline`);
        (it.deadline === k0 ? today : older).push({ kind: 'task', id: inst.id, inst });
      }
    }
    if (it.type !== 'plan' || !it.steps?.length) continue;
    const due = stepsDue(it);
    const now = [], before = [];
    for (const s of it.steps) {
      const k = s.date || due;
      if (!k || k > k0) continue;
      if (s.done) done += k === k0;
      else if (k === k0) now.push(s);
      else if (k >= oldStep) before.push(s);
    }
    if (now.length) today.push({ kind: 'plan', id: `${it.id}:hoy`, plan: it, steps: now });
    if (before.length) older.push({ kind: 'plan', id: `${it.id}:antes`, plan: it, steps: before });
  }
  const left = today.reduce((n, e) => n + (e.steps?.length ?? 1), 0);
  for (const i of engine.instancesInRange(d0, d1, { all: true, types: ['task'] })) {
    if (i.kind === 'item' && i.done && i.inAgenda && !i.openEnd && i.end > d0 && i.end <= d1) done++;
  }

  const tomorrow = engine.instancesInRange(d1, d2, { all: true }).filter((i) => i.inAgenda && !i.done && !(i.kind === 'deadline' && i.item.done));
  // Una tarea que ese mismo día está programada y tiene su fecha límite sale una sola vez
  const next = tomorrow.filter((i) => i.kind !== 'deadline' || !tomorrow.some((o) => o.kind === 'item' && o.item === i.item));
  return { day: d0, next, nextKey: k1, today, older, done, total: done + left };
}

// ---------------- Cambios (se llaman dentro de store.mutate) ----------------

const liveStep = (e, s) => store.getItem(e.plan.id)?.steps.find((x) => x.id === s.id);

/** Da por hecha una entrada (o solo uno de los pasos de un planning) */
export function finish(entry, stepId = null) {
  if (entry.kind === 'task') {
    // (una fecha límite no se «completa»: se completa su tarea)
    if (entry.inst.kind === 'deadline') store.getItem(entry.inst.item.id).done = true;
    else engine.applyDone(entry.inst, true);
    return;
  }
  for (const s of entry.steps) {
    if (stepId && s.id !== stepId) continue;
    const x = liveStep(entry, s);
    if (x) Object.assign(x, { done: true, doneAt: Date.now() });
  }
}

/** Pasa una entrada (o uno de sus pasos) a otro día. Los pasos toman esa fecha y salen en la agenda */
export function postpone(entry, day, stepId = null) {
  if (entry.kind === 'task') {
    const it = store.getItem(entry.inst.item.id);
    if (it.start) engine.passToDay(entry.inst.kind === 'deadline' ? engine.buildInstance(it, null) : entry.inst, day);
    else Object.assign(it, { start: `${dateKey(day)}T00:00`, allDay: true, duration: 1440 }); // solo tenía fecha límite
    return;
  }
  for (const s of entry.steps) {
    if (stepId && s.id !== stepId) continue;
    const x = liveStep(entry, s);
    if (x) x.date = dateKey(day);
  }
}

// ---------------- Aviso ----------------

const short = (s, n = 60) => ([...s].length > n ? `${[...s].slice(0, n - 1).join('').trimEnd()}…` : s);

/** «Mañana (mar 5): 9:30 Nuclear · Simulacro 1; 15:00 …» */
function nextLine(r) {
  const when = `Mañana (${fmtDate(parseLocal(r.nextKey)).split(' ').slice(0, 2).join(' ')})`;
  // Lo que ya venía de antes y sigue (unas vacaciones, una tarea de una semana) no hace falta recordarlo cada noche
  const d1 = parseLocal(r.nextKey), d2 = addDays(d1, 1);
  const list = r.next.filter((i) => i.start >= d1 || (i.item.type === 'task' && i.end <= d2));
  if (!list.length) return { any: false, line: `${when}: nada en la agenda` };
  // Si no caben todos, que no falte un examen
  const pick = new Set([...list.filter((i) => i.item.exam), ...list].slice(0, MAX_NEXT));
  const txt = list.filter((i) => pick.has(i)).sort((a, b) => a.allDay - b.allDay || a.start - b.start)
    .map((i) => `${i.allDay || i.start < d1 ? '' : `${fmtTime(i.start).replace(/^0/, '')} `}${i.item.exam ? '📝 ' : ''}${short(i.title)}`);
  const more = list.length - txt.length;
  return { any: true, line: `${when}: ${txt.join('; ')}${more > 0 ? ` y ${more} más` : ''}` };
}

/** Lo que lleva el aviso: { manana, habia, quedan: [{ t, ids, pasos }] } (lo mismo que recibe Alarmas.java) */
function noticeData(r) {
  const n = nextLine(r);
  if (!n.any && !r.today.length) return null; // ni mañana hay nada ni queda nada: esa noche no se avisa
  return {
    manana: n.line,
    habia: r.total > 0,
    quedan: r.today.map((e) => (e.kind === 'plan'
      ? { t: short(e.plan.title || '(sin título)'), ids: e.steps.map((s) => `${e.plan.id}#${s.id}`), pasos: true }
      : { t: short(e.inst.kind === 'deadline' ? e.inst.item.title : e.inst.title), ids: [e.inst.kind === 'deadline' ? e.inst.item.id : e.id], pasos: false })),
  };
}

/** Texto del aviso. Tiene que coincidir con Alarmas.java → textoRepaso */
export function noticeText(d) {
  const names = d.quedan.map((q) => (q.pasos ? `${q.t} (${q.ids.length} ${q.ids.length === 1 ? 'paso' : 'pasos'})` : q.t));
  const left = names.slice(0, MAX_LEFT).join('; ') + (names.length > MAX_LEFT ? ` y ${names.length - MAX_LEFT} más` : '');
  return d.manana + (names.length ? `\nSin acabar hoy: ${left}` : d.habia ? '\n✓ Hoy no te ha quedado nada por hacer' : '');
}

export const isReview = (id) => String(id ?? '').startsWith(PREFIX);
/** Día (clave) de un aviso de repaso */
export const reviewKey = (id) => String(id).slice(PREFIX.length);

/** Avisos de repaso del intervalo (t0, t1], con la misma forma que el resto (ver notify.js → dueBetween) */
export function reviewsBetween(t0, t1) {
  if (reviewMinutes() == null) return [];
  const out = [];
  const now = Date.now();
  const end = Math.min(t1, now + AHEAD_DAYS * 86400e3);
  for (let d = addDays(startOfDay(new Date(Math.max(t0, now - 86400e3))), -1); +d <= end; d = addDays(d, 1)) {
    const at = reviewAt(d);
    if (at <= t0 || at > end) continue;
    const notice = noticeData(reviewData(d));
    if (!notice) continue;
    const key = dateKey(d);
    out.push({
      at,
      r: { id: 'noche', level: store.get().settings.reviewLevel ?? 'sound', review: true },
      inst: { id: PREFIX + key, kind: 'review', item: { type: 'review' }, title: 'Repaso de la noche', icon: '🌙', color: '#5b4bdb', start: new Date(at), end: new Date(at), notice },
    });
  }
  return out;
}
