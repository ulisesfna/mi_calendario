// Archivos de plan («mi-calendario/plan»): un formato sencillo para que una persona o un agente (Claude…)
// convierta cualquier plan (un PDF, una foto, un texto) en algo que la app importa de una vez.
import * as store from './store.js';
import { norm, parseLocal, dateKey, uid } from './util.js';

export const PLAN_FORMAT = 'mi-calendario/plan';

const SLOTS = { manana: '09:30-13:00', tarde: '15:00-20:00', noche: '21:00-22:00' };
const KINDS = { sesion: 'sesion', planning: 'sesion', plan: 'sesion', estudio: 'sesion', evento: 'evento', tarea: 'tarea', examen: 'examen', libre: 'libre', descanso: 'libre' };

/** Texto que se copia para pedirle a un agente que haga el archivo */
export const AGENT_PROMPT = `Convierte el documento que te adjunto en un archivo .json para mi app de calendario.
Devuélveme SOLO el JSON (o un archivo .json), sin explicaciones, con este formato:

{
  "formato": "${PLAN_FORMAT}",
  "version": 1,
  "nombre": "Finales enero 2027",
  "franjas": { "mañana": "09:30-13:00", "tarde": "15:00-20:00" },
  "categorias": {
    "Nuclear": { "color": "#e8590c", "icono": "⚛️", "alias": ["Física Nuclear y de Partículas"] }
  },
  "sesiones": [
    {
      "fecha": "2027-01-02",
      "franja": "mañana",
      "categoria": "Nuclear",
      "titulo": "Capas y masas (SEMF)",
      "objetivo": "Primeros patrones y empezar el formulario",
      "pasos": ["Recetas: capas y SEMF", "A mano: 2.1, 2015 Q3 y 2017 Q2", "Formulario: SEMF y Schmidt"]
    },
    { "fecha": "2027-01-08", "franja": "mañana", "categoria": "Nuclear", "titulo": "EXAMEN", "tipo": "examen" },
    { "fecha": "2027-01-20", "titulo": "Día libre", "tipo": "libre" }
  ]
}

Reglas:
- "fecha": AAAA-MM-DD (obligatoria). "titulo": corto, sin repetir la categoría (obligatorio).
- "franja": una de las de "franjas". En su lugar se puede poner "hora": "16:00-18:30". Sin ninguna de las dos, ocupa todo el día.
- "tipo": "sesion" (por defecto: sesión de estudio con pasos), "examen", "evento", "tarea" o "libre" (sin avisos).
- "objetivo" (opcional): una frase. "pasos" (opcional): de 2 a 4 líneas muy resumidas, no todo el detalle del documento.
- "categorias": una por asignatura o tema, con un color distinto; en "alias", otros nombres con los que la pueda tener en la app (también en catalán).
- No incluyas lo opcional ni inventes nada que no esté en el documento.
`;

/** ¿Este texto parece un archivo de plan? (se detecta solo, da igual el nombre del archivo) */
export const looksLikePlan = (text) => /"formato"\s*:\s*"mi-calendario\/plan"/.test(text) || (/^\s*(```\w*\s*)?\{/.test(text) && /"sesiones"\s*:/.test(text));

function parseTimes(s) {
  const m = String(s ?? '').match(/^\s*(\d{1,2})(?:[:.h](\d{2}))?\s*h?\s*(?:-|–|—|a)\s*(\d{1,2})(?:[:.h](\d{2}))?\s*h?\s*$/i);
  if (!m) return null;
  const a = +m[1] * 60 + +(m[2] ?? 0), b = +m[3] * 60 + +(m[4] ?? 0);
  if (a >= 1440 || b > 1440 || +(m[2] ?? 0) > 59 || +(m[4] ?? 0) > 59) return null;
  return { from: a, minutes: b > a ? b - a : b + 1440 - a };
}

const text = (v) => (v == null ? '' : String(v).trim());
const color = (v) => (/^#[0-9a-f]{6}$/i.test(text(v)) ? text(v) : null);

/**
 * Lee un archivo de plan. Devuelve { nombre, categorias: [{ name, color, icon, alias }], sesiones, avisos }.
 * Admite el JSON suelto o dentro de un bloque de código, con texto alrededor (como suelen contestar los agentes).
 * Lo que no se entiende de una sesión se cuenta en `avisos`; si no hay nada aprovechable, lanza un error.
 */
export function parsePlan(raw) {
  const a = raw.indexOf('{'), b = raw.lastIndexOf('}');
  let j;
  try {
    j = JSON.parse(raw.slice(a, b + 1));
  } catch (e) {
    throw new Error(`El archivo del plan tiene un error de formato (${e.message}). Pídele al agente que lo corrija.`);
  }
  if (!Array.isArray(j.sesiones)) throw new Error('Al archivo le falta la lista «sesiones».');
  const slots = Object.fromEntries(Object.entries({ ...SLOTS }).map(([k, v]) => [k, parseTimes(v)]));
  const avisos = [];
  for (const [k, v] of Object.entries(j.franjas ?? {})) {
    const t = parseTimes(v);
    if (t) slots[norm(k)] = t;
    else avisos.push(`Franja «${k}»: no entiendo «${v}»`);
  }
  const cats = new Map();
  const addCat = (name, c = {}) => {
    const k = norm(name);
    if (!k || cats.has(k)) return;
    cats.set(k, { key: k, name: text(name), color: color(c?.color), icon: text(c?.icono), alias: (Array.isArray(c?.alias) ? c.alias : []).map(text).filter(Boolean) });
  };
  Object.entries(j.categorias ?? {}).forEach(([n, c]) => addCat(n, c));

  const sesiones = [];
  j.sesiones.forEach((s, i) => {
    const where = `Sesión ${i + 1}${s?.titulo ? ` («${text(s.titulo)}»)` : ''}`;
    const fecha = text(s?.fecha);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || dateKey(parseLocal(fecha)) !== fecha) return avisos.push(`${where}: fecha no válida «${fecha}»; no se importa`);
    const titulo = text(s.titulo);
    if (!titulo) return avisos.push(`${where}: sin título; no se importa`);
    const franja = norm(s.franja);
    let time = s.hora ? parseTimes(s.hora) : null;
    if (s.hora && !time) avisos.push(`${where}: no entiendo la hora «${s.hora}»`);
    if (!time && franja) {
      time = slots[franja] ?? null;
      if (!time) avisos.push(`${where}: no sé qué franja es «${s.franja}»; se pone todo el día`);
    }
    const tipo = KINDS[norm(s.tipo || 'sesion')];
    if (!tipo) avisos.push(`${where}: tipo «${s.tipo}» desconocido; se importa como sesión`);
    if (s.categoria) addCat(s.categoria);
    sesiones.push({
      fecha, titulo, time, tipo: tipo ?? 'sesion', cat: norm(s.categoria), franja: s.hora || !franja ? '' : text(s.franja),
      objetivo: text(s.objetivo), pasos: (Array.isArray(s.pasos) ? s.pasos : s.pasos ? [s.pasos] : []).map(text).filter(Boolean),
    });
  });
  if (!sesiones.length) throw new Error(`No hay ninguna sesión que se pueda importar. ${avisos[0] ?? ''}`);
  sesiones.sort((x, y) => (x.fecha + String(x.time?.from ?? -1).padStart(5, '0') < y.fecha + String(y.time?.from ?? -1).padStart(5, '0') ? -1 : 1));
  return { nombre: text(j.nombre) || 'Plan', categorias: [...cats.values()].filter((c) => sesiones.some((s) => s.cat === c.key)), sesiones, avisos };
}

const words = (s) => norm(s).split(/[^a-z0-9]+/).filter((w) => w.length > 2);

/** Categoría de la app que corresponde a una del plan («Nuclear» → «Física Nuclear y de Partículas»), o null */
export function matchCategory(c) {
  const all = store.get().categories;
  const names = [c.name, ...c.alias];
  const exact = all.find((x) => names.some((n) => norm(n) === norm(x.name)));
  if (exact) return exact.id;
  let best = null, extra = Infinity;
  for (const x of all) {
    const w = words(x.name);
    for (const n of names) {
      const need = words(n);
      if (!need.length || !need.every((q) => w.includes(q))) continue;
      if (w.length - need.length < extra) [best, extra] = [x.id, w.length - need.length];
    }
  }
  return best;
}

export const planSource = (nombre) => `plan:${norm(nombre)}`;
const sessionStart = (s) => `${s.fecha}T${s.time ? `${String(Math.floor(s.time.from / 60)).padStart(2, '0')}:${String(s.time.from % 60).padStart(2, '0')}` : '00:00'}`;

/** Exámenes que ya había ese día (sin contar los de una importación anterior de este mismo plan) */
export function examOnDay(fecha, nombre) {
  return store.get().items.find((i) => i.exam && i.start?.slice(0, 10) === fecha && i.source !== planSource(nombre)) ?? null;
}

/**
 * Crea los elementos de un plan (se llama dentro de store.mutate).
 * as: 'plan' | 'event' | 'task' (cómo se guardan las sesiones) · catOf: clave del plan → id de categoría
 * Al volver a importar se sustituye lo anterior, conservando los pasos y sesiones ya marcados como hechos.
 */
export function addPlanItems(st, plan, sesiones, { as = 'plan', catOf, replace = true }) {
  const source = planSource(plan.nombre);
  const names = new Map(plan.categorias.map((c) => [c.key, c.name]));
  const key = (start, title) => `${start?.slice(0, 10)}|${norm(title)}`;
  const old = new Map();
  if (replace) {
    st.items.filter((i) => i.source === source).forEach((i) => old.set(key(i.start, i.title), i));
    st.items = st.items.filter((i) => i.source !== source);
  }
  for (const s of sesiones) {
    const type = s.tipo === 'sesion' ? as : s.tipo === 'tarea' ? 'task' : 'event';
    const title = names.get(s.cat) ? `${names.get(s.cat)} · ${s.titulo}` : s.titulo;
    const prev = old.get(key(s.fecha, title));
    const wasDone = (t) => [...(prev?.steps ?? []), ...(prev?.checklist ?? [])].find((x) => x.text === t && x.done);
    const list = s.pasos.map((t) => ({ id: uid(), text: t, done: !!wasDone(t) }));
    st.items.push(store.newItem({
      type, title, source, categoryId: catOf.get(s.cat) ?? null,
      start: sessionStart(s), allDay: !s.time, duration: s.time ? s.time.minutes : 1440,
      inAgenda: true,
      // En los plannings (y tareas) los pasos se pueden ir marcando; en los eventos van en las notas
      notes: type === 'event' ? [s.objetivo, ...s.pasos.map((p) => `• ${p}`)].filter(Boolean).join('\n') : s.objetivo,
      steps: type === 'plan' ? list.map((x) => ({ ...x, date: null, doneAt: wasDone(x.text)?.doneAt ?? null })) : [],
      checklist: type === 'task' ? list : [],
      done: type === 'task' && !!prev?.done,
      ...(s.tipo === 'examen' ? { exam: true } : type === 'event' ? { exam: false } : {}),
      ...(s.tipo === 'libre' ? { reminders: [], icon: '🌿' } : {}),
    }));
  }
  return sesiones.length;
}
