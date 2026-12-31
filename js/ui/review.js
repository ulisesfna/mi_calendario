// Pantalla del repaso de la noche: lo que ha quedado sin hacer (Hecha / Pasar a mañana) y lo que hay mañana.
import * as store from '../store.js';
import { ctx, openModal } from './dom.js';
import { finish, postpone, reviewData, reviewDay } from '../review.js';
import { addDays, dateKey, DAY_LONG, diffDays, esc, fmtDate, fmtTime, MONTHS, parseLocal } from '../util.js';

let isOpen = false;

/** key: día de la notificación que se ha tocado (si no, el de hoy) */
export function openReview(key = null) {
  if (isOpen) return;
  const day = reviewDay(key);
  const next = addDays(day, 1);
  // Repasando ayer (de madrugada, o a la mañana siguiente), «el día siguiente» ya es hoy
  const isToday = diffDays(new Date(), next) === 0;
  const nextName = isToday ? 'hoy' : 'mañana';
  let changes = 0; // cambios hechos en esta pantalla (los que puede quitar su botón «Deshacer»)
  let off = () => {};
  isOpen = true;

  openModal({
    title: `🌙 Repaso del ${DAY_LONG[day.getDay()]} ${day.getDate()}`,
    className: 'review-modal',
    onClose: () => {
      isOpen = false;
      off();
    },
    build(body, close) {
      let data;
      let showOlder = false;
      const render = () => {
        data = reviewData(day);
        const top = body.scrollTop;
        body.innerHTML = html(data, { nextName, isToday, showOlder, undo: changes > 0 });
        body.scrollTop = top;
        body.querySelector('details')?.addEventListener('toggle', (e) => (showOlder = e.target.open));
      };
      const change = (label, fn) => {
        changes++;
        store.mutate(label, fn); // (al cambiar los datos se vuelve a dibujar, ver abajo)
      };
      body.addEventListener('click', (e) => {
        const b = e.target.closest('[data-rv]');
        if (!b) return;
        const act = b.dataset.rv;
        if (act === 'close') return close();
        if (act === 'undo') {
          changes--;
          return store.undo();
        }
        if (act === 'open') {
          close();
          return ctx.openInstance(b.dataset.inst, dateKey(next));
        }
        if (act === 'all') return change(`Pasar todo a ${nextName}`, () => data.today.forEach((x) => postpone(x, next)));
        const entry = [...data.today, ...data.older].find((x) => x.id === b.closest('[data-entry]').dataset.entry);
        const step = b.closest('[data-step]')?.dataset.step ?? null;
        if (act === 'done') change('Completar', () => finish(entry, step));
        if (act === 'move') change(`Pasar a ${nextName}`, () => postpone(entry, next, step));
      });
      // Si cambia algo por otro lado (llega de otro dispositivo, se marca en el widget…), ponerse al día
      off = store.subscribe(() => body.isConnected && render());
      render();
    },
  });
}

function html(d, { nextName, isToday, showOlder, undo }) {
  const Next = nextName[0].toUpperCase() + nextName.slice(1);
  const pct = d.total ? Math.round((d.done / d.total) * 100) : 0;
  return `
    ${d.total ? `<div class="rv-progress"><div class="progress" style="--c:var(--ok)"><div style="width:${pct}%"></div></div>
      <span class="small muted">Hecho: ${d.done} de ${d.total}</span></div>` : ''}
    <section class="rv-sec">
      <h3>Sin acabar ${d.today.length > 1 ? `<button type="button" class="btn small" data-rv="all">Todo a ${nextName}</button>` : ''}</h3>
      ${d.today.length ? d.today.map((e) => entryHTML(e, nextName)).join('')
        : `<p class="rv-ok">${d.total ? '✓ No ha quedado nada por hacer.' : 'Ese día no tenía tareas ni pasos.'}</p>`}
    </section>
    ${d.older.length ? `<details class="rv-sec" ${showOlder ? 'open' : ''}><summary>⏳ De días anteriores <span class="count">${d.older.length}</span></summary>
      ${d.older.map((e) => entryHTML(e, nextName, true)).join('')}</details>` : ''}
    <section class="rv-sec">
      <h3>${Next} <span class="muted small">${fmtDate(addDays(d.day, 1))}</span></h3>
      ${d.next.length ? d.next.map((i) => nextHTML(i, addDays(d.day, 1))).join('') : `<p class="rv-ok">${isToday ? 'Hoy no hay nada en la agenda.' : 'No hay nada en la agenda.'}</p>`}
    </section>
    <div class="modal-actions">${undo ? '<button type="button" class="btn" data-rv="undo">↶ Deshacer</button>' : ''}<span class="grow"></span>
      <button type="button" class="btn primary" data-rv="close">Listo</button></div>`;
}

const shortDate = (x) => `${x.getDate()} ${MONTHS[x.getMonth()].slice(0, 3)}`;

const buttons = (nextName, what, all = false) => `<span class="rv-btns">
  <button type="button" class="btn small" data-rv="done" title="Hecha: ${esc(what)}">✔ ${all ? 'Todo' : 'Hecha'}</button>
  <button type="button" class="btn small" data-rv="move" title="Pasar a ${nextName}: ${esc(what)}">→ ${all ? 'Todo a ' : ''}${nextName}</button></span>`;

function entryHTML(e, nextName, old = false) {
  if (e.kind === 'plan') {
    const icon = store.itemIcon(e.plan) || '🗺️';
    return `<div class="rv-entry" data-entry="${esc(e.id)}" style="--c:${store.itemColor(e.plan)}">
      <div class="rv-row"><span class="rv-t">${esc(icon)} ${esc(e.plan.title || '(sin título)')}
        ${old && e.plan.start && !e.plan.recurrence ? `<span class="rv-m">${fmtDate(parseLocal(e.plan.start))}</span>` : ''}</span>
        ${e.steps.length > 1 ? buttons(nextName, 'todos los pasos', true) : ''}</div>
      ${e.steps.map((s) => `<div class="rv-row rv-step" data-step="${esc(s.id)}">
        <button type="button" class="rv-check" data-rv="done" title="Hecho" aria-label="Hecho: ${esc(s.text)}"><span class="chip-check"></span></button>
        <span class="rv-t">${esc(s.text || '(paso)')}</span>
        <button type="button" class="btn small" data-rv="move" aria-label="Pasar a ${nextName}: ${esc(s.text)}">→ ${nextName}</button></div>`).join('')}
    </div>`;
  }
  const { inst } = e;
  const it = inst.item;
  const cat = store.getCategory(it.categoryId);
  const subs = (it.checklist ?? []).filter((x) => !x.done).length;
  const when = inst.kind === 'deadline' ? `fecha límite: ${shortDate(inst.start)}`
    : inst.pending === 'running' ? `en curso desde el ${shortDate(inst.start)}`
    : old ? `venció el ${shortDate(inst.allDay ? addDays(inst.end, -1) : inst.end)}`
    : inst.allDay ? '' : `${fmtTime(inst.start)}–${fmtTime(inst.end)}`;
  const meta = [when, cat ? esc(cat.name) : '', subs ? `${subs} ${subs === 1 ? 'subtarea' : 'subtareas'} sin marcar` : ''].filter(Boolean).join(' · ');
  return `<div class="rv-entry" data-entry="${esc(e.id)}" style="--c:${inst.color}">
    <div class="rv-row"><span class="rv-t">${esc(store.itemIcon(it) || '✅')} ${esc(inst.kind === 'deadline' ? it.title : inst.title)}${meta ? `<span class="rv-m">${meta}</span>` : ''}</span>
      ${buttons(nextName, inst.title)}</div></div>`;
}

function nextHTML(i, day) {
  const it = i.item;
  const time = i.allDay ? 'todo el día' : i.start >= day ? fmtTime(i.start) : i.end < addDays(day, 1) ? `→ ${fmtTime(i.end)}` : 'sigue';
  const steps = i.kind === 'item' && it.type === 'plan' ? (it.steps ?? []).filter((s) => !s.done && !s.date).length : 0;
  // Debajo del título: dónde es, la primera línea de las notas (en un plan importado, el objetivo) y los pasos
  const note = i.kind === 'step' ? `📋 ${it.title}`
    : [it.location ? `📍 ${it.location}` : '', (it.notes ?? '').split('\n')[0].slice(0, 120), steps ? `${steps} ${steps === 1 ? 'paso' : 'pasos'}` : ''].filter(Boolean).join(' · ');
  return `<button type="button" class="rv-next" data-rv="open" data-inst="${esc(i.id)}" style="--c:${i.color}">
    <span class="rv-time">${time}</span><span class="sr-bar"></span>
    <span class="rv-t">${it.exam ? '📝 ' : ''}${i.icon ? `${esc(i.icon)} ` : ''}${esc(i.title)}${note ? `<span class="rv-m">${esc(note)}</span>` : ''}</span></button>`;
}
