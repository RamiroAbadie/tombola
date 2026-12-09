// The draw "show". It only *displays* a result that the server already chose
// and stored; nothing here influences who wins.
import { h, mount, num, sleep } from './dom.js';
import { createConfetti } from './confetti.js';

/** `actions` (optional) returns extra elements for the final screen, e.g. the save button. */
export function playShow(d, { onDone, actions } = {}) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let skipped = false;
  let closed = false;
  const canvas = h('canvas');
  const stage = h('div.show-stage');
  const winnersSoFar = h('div.show-list');
  const fsBtn = h('button', { type: 'button', onclick: () => toggleFullscreen() }, '⛶', h('span.lbl', ' Pantalla completa'));
  const skipBtn = h('button', { type: 'button', onclick: () => { skipped = true; } }, 'Omitir ⏭');
  const root = h('div.show', { role: 'dialog', 'aria-label': 'Sorteo en curso' },
    h('div.rays'),
    h('div.show-top', h('span.brand', h('img', { src: '/favicon.svg', alt: '', width: 26, height: 26 }), 'Tómbola'),
      h('div.show-controls', document.fullscreenEnabled ? fsBtn : null, skipBtn)),
    stage, canvas);
  document.body.append(root);
  document.body.style.overflow = 'hidden';
  const confetti = createConfetti(canvas);

  const badge = d.isDemo ? h('span.show-badge', 'DEMO · DATOS FICTICIOS') : d.mode === 'test' ? h('span.show-badge.test', 'SORTEO DE PRUEBA') : null;
  const titleEl = () => h('div', badge?.cloneNode(true), h('div.show-title', d.title || 'Sorteo'), d.prize ? h('div.show-sub', `🎁 ${d.prize}`) : null);

  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else root.requestFullscreen?.().catch(() => {});
  }

  /** Waits, but resolves immediately once the user skips. */
  const wait = async (ms) => {
    const end = performance.now() + ms;
    while (!skipped && !closed && performance.now() < end) await sleep(Math.min(50, end - performance.now()));
  };

  function close() {
    if (closed) return;
    closed = true;
    confetti.destroy();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    root.remove();
    document.body.style.overflow = '';
    onDone?.();
  }

  async function spin(slot, finalName) {
    const pool = d.animationNames?.length ? d.animationNames : [finalName];
    const total = reduced ? 600 : 2600;
    const t0 = performance.now();
    slot.classList.add('spinning');
    let i = Math.floor(Math.random() * pool.length);
    while (!skipped && !closed) {
      const t = (performance.now() - t0) / total;
      if (t >= 1) break;
      slot.textContent = `@${pool[i++ % pool.length]}`;
      await sleep(40 + 260 * t ** 2.2); // decelerates
    }
    slot.classList.remove('spinning');
    slot.textContent = finalName ? `@${finalName}` : 'Vacante';
    slot.classList.add('revealed');
  }

  function finalScreen() {
    if (closed) return;
    const winners = d.winners.filter(Boolean);
    mount(stage,
      titleEl(),
      h('div.show-final', h('h2', winners.length === 1 ? '¡Felicitaciones!' : '¡Felicitaciones a los ganadores!')),
      h('div.show-list', d.winners.map((w) => h('span.w', w ? `🏆 @${w}` : 'Vacante'))),
      d.alternates.length ? [h('div.show-sub', 'Suplentes'), h('div.show-list', d.alternates.map((a, i) => h('span.a', `${i + 1}. @${a}`)))] : null,
      h('div.show-sub', `Entre ${num(d.stats.participants)} participantes · ID ${d.id}`),
      actions
        ? h('div.show-actions', actions(), h('button.btn', { type: 'button', onclick: close }, 'Ver resultados →'))
        : h('button.btn.btn-sun.btn-xl', { type: 'button', onclick: close, style: { marginTop: '12px' } }, 'Ver resultados'));
    skipBtn.textContent = 'Cerrar ✕';
    skipBtn.onclick = close;
    confetti.rain(reduced ? 40 : 220);
  }

  (async () => {
    // Countdown
    for (const n of [3, 2, 1]) {
      if (skipped) break;
      mount(stage, titleEl(), h('div.countdown', String(n)), h('div.show-sub', `${num(d.stats.participants)} participantes · ${num(d.stats.totalEntries)} oportunidades`));
      await wait(reduced ? 400 : 900);
    }
    // Winners, one by one
    for (let i = 0; i < d.winners.length && !skipped; i++) {
      const slot = h('div.slot', '…');
      mount(stage, titleEl(), h('div.slot-label', d.winners.length > 1 ? `Ganador ${i + 1} de ${d.winners.length}` : 'Ganador'), slot, winnersSoFar);
      await spin(slot, d.winners[i]);
      if (skipped) break;
      const r = slot.getBoundingClientRect();
      confetti.burst(r.left + r.width / 2, r.top + r.height / 2, 180);
      await wait(reduced ? 700 : 1700);
      winnersSoFar.append(h('span.w', `🏆 @${d.winners[i] || 'vacante'}`));
    }
    // Alternates
    if (!skipped && d.alternates.length) {
      const list = h('div.show-list');
      mount(stage, titleEl(), h('div.slot-label', 'Suplentes'), list);
      for (let i = 0; i < d.alternates.length && !skipped; i++) {
        list.append(h('span.a', `${i + 1}. @${d.alternates[i]}`));
        await wait(reduced ? 150 : 450);
      }
      await wait(900);
    }
    finalScreen();
  })();

  return { close };
}
