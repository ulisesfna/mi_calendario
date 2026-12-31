// Buscador: títulos, notas, lugares, categorías, pasos y subtareas de todo el calendario.
import * as store from '../store.js';
import * as engine from '../engine.js';
import { ctx, openModal } from './dom.js';
import { addDays, dateKey, esc, fmtDate, fmtTime, norm, startOfDay } from '../util.js';

const MAX = 60;
const TYPES = [['', 'Todo'], ['event', '📅 Eventos'], ['task', '✅ Tareas'], ['plan', '🗺️ Plannings']];
let lastQuery = '', lastType = ''; // se recuerdan mientras la app está abierta

/** Dónde mirar en cada elemento, de más a menos importante */
function fields(it) {
  return [
    ['title', it.title], ['cat', store.categoryChain(it.categoryId).map((c) => c.name).join(' › ')], ['loc', it.location],
    ['notes', it.notes], ...(it.steps ?? []).map((s) => ['step', s.text]), ...(it.checklist ?? []).map((s) => ['step', s.text]),
    ...Object.values(it.overrides ?? {}).filter((o) => o.title).map((o) => ['title2', o.title]),
  ].filter(([, v]) => v);
}

/** La aparición que interesa: la próxima (o la que está en curso) y, si ya no hay más, la última */
function bestInstance(it, now) {
  if (!it.start) return null;
  const next = engine.nextOccurrences(it, now, 1)[0];
  if (next) return next;
  const keys = engine.itemKeys(it, '0000-01-01', dateKey(addDays(now, 1)));
  return keys.length ? engine.buildInstance(it, keys.at(-1)) : null;
}

/**
 * Elementos que contienen todas las palabras (sin importar acentos ni mayúsculas).
 * Primero los que lo tienen en el título; dentro de cada grupo, lo próximo antes que lo pasado.
 */
export function search(query, { type = '', now = new Date() } = {}) {
  const q = norm(query).split(/\s+/).filter(Boolean);
  if (!q.length) return { total: 0, list: [] };
  const found = [];
  for (const it of store.get().items) {
    if (type && it.type !== type) continue;
    const fs = fields(it).map(([k, v]) => [k, v, norm(v)]);
    if (!q.every((w) => fs.some(([, , n]) => n.includes(w)))) continue;
    const title = norm(it.title);
    const rank = q.every((w) => title.includes(w)) ? (title.startsWith(q[0]) ? 0 : 1) : 2;
    const hit = rank < 2 ? null : fs.find(([k, , n]) => k !== 'title' && k !== 'cat' && q.some((w) => n.includes(w)));
    found.push({ it, rank, hit: hit?.[1] ?? '' });
  }
  const t0 = +startOfDay(now);
  for (const r of found) {
    r.inst = bestInstance(r.it, now);
    const at = r.inst ? +r.inst.start : null;
    r.past = at != null && +r.inst.end <= t0;
    r.dist = at == null ? 0 : Math.abs(at - t0);
  }
  found.sort((a, b) => a.rank - b.rank || a.past - b.past || a.dist - b.dist);
  return { total: found.length, list: found.slice(0, MAX) };
}

/** Marca en negrita lo buscado (se compara sin acentos, letra a letra para no descolocar el texto) */
export function highlight(text, query) {
  const chars = [...String(text)];
  const plain = chars.map((c) => norm(c) || ' ');
  // norm() de una letra da una letra; si no (ligaduras, emojis raros…), no se marca nada
  if (plain.some((c) => [...c].length !== 1)) return esc(text);
  const s = plain.join('');
  const on = new Array(chars.length).fill(false);
  for (const w of norm(query).split(/\s+/).filter(Boolean)) {
    const len = [...w].length;
    const flat = [...s];
    for (let i = 0; i + len <= flat.length; i++) if (flat.slice(i, i + len).join('') === w) on.fill(true, i, i + len);
  }
  let out = '';
  chars.forEach((c, i) => {
    if (on[i] && !on[i - 1]) out += '<mark>';
    out += esc(c);
    if (on[i] && !on[i + 1]) out += '</mark>';
  });
  return out;
}

/** Trozo del texto alrededor de lo encontrado */
function snippet(text, query) {
  const flat = String(text).replace(/\s+/g, ' ');
  const n = norm(flat);
  const at = Math.max(0, Math.min(...norm(query).split(/\s+/).filter(Boolean).map((w) => (n.indexOf(w) < 0 ? Infinity : n.indexOf(w)))));
  const from = Number.isFinite(at) ? Math.max(0, at - 25) : 0;
  return `${from ? '…' : ''}${flat.slice(from, from + 90)}${flat.length > from + 90 ? '…' : ''}`;
}

function rowHTML(r, q, now) {
  const { it, inst } = r;
  const cat = store.getCategory(it.categoryId);
  const year = inst && inst.start.getFullYear() !== now.getFullYear() ? ` ${inst.start.getFullYear()}` : '';
  const when = inst ? `${fmtDate(inst.start)}${year}${inst.allDay ? '' : ` · ${fmtTime(inst.start)}`}${inst.recurring ? ' ↻' : ''}` : 'sin fecha';
  const done = inst ? inst.done : it.done;
  const icon = store.itemIcon(it) || { event: '📅', task: '✅', plan: '🗺️' }[it.type];
  return `<button type="button" class="sr ${r.past ? 'past' : ''} ${done ? 'done' : ''}" data-item="${it.id}" data-inst="${inst ? esc(inst.id) : ''}" data-day="${inst ? dateKey(inst.start) : ''}" style="--c:${store.itemColor(it)}">
    <span class="sr-bar"></span>
    <span class="sr-main"><span class="sr-t">${done ? '✔ ' : ''}${esc(icon)} ${highlight(it.title || '(sin título)', q)}</span>
      <span class="sr-m">${when}${cat ? ` · ${highlight(cat.name, q)}` : ''}</span>
      ${r.hit ? `<span class="sr-m">${highlight(snippet(r.hit, q), q)}</span>` : ''}</span>
  </button>`;
}

export function openSearch() {
  openModal({
    title: 'Buscar',
    wide: true,
    className: 'search-modal',
    build(body, close) {
      body.innerHTML = `<input class="input big" type="search" name="q" placeholder="Título, notas, lugar, asignatura…" autocomplete="off" enterkeyhint="search" autofocus>
        <div class="chips">${TYPES.map(([k, l]) => `<button type="button" class="chipbtn" data-type="${k}">${l}</button>`).join('')}</div>
        <div class="sr-list" aria-live="polite"></div>`;
      const input = body.querySelector('input'), list = body.querySelector('.sr-list');
      input.value = lastQuery;
      const render = () => {
        lastQuery = input.value;
        body.querySelectorAll('[data-type]').forEach((b) => b.classList.toggle('on', b.dataset.type === lastType));
        const q = lastQuery.trim(), now = new Date();
        const r = search(q, { type: lastType, now });
        list.innerHTML = !q ? '<p class="muted small">Escribe para buscar en todo el calendario, también en lo pasado y en lo que está fuera de la agenda.</p>'
          : !r.total ? '<p class="empty">No hay nada con eso.</p>'
          : r.list.map((x) => rowHTML(x, q, now)).join('') + (r.total > MAX ? `<p class="muted small">Se muestran ${MAX} de ${r.total}: escribe algo más para afinar.</p>` : '');
      };
      let t = null;
      input.addEventListener('input', () => {
        clearTimeout(t);
        t = setTimeout(render, 80);
      });
      const open = (row) => {
        const { inst, day, item } = row.dataset;
        close();
        if (!inst) return ctx.openEditor({ itemId: item });
        ctx.openInstance(inst, day);
      };
      input.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        render();
        const first = list.querySelector('.sr');
        if (first) open(first);
      });
      body.addEventListener('click', (e) => {
        const ty = e.target.closest('[data-type]');
        if (ty) {
          lastType = ty.dataset.type;
          return render();
        }
        const row = e.target.closest('.sr');
        if (row) open(row);
      });
      render();
      input.select();
    },
  });
}
