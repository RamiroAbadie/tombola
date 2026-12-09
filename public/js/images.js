// Shareable result images drawn on a canvas (1080×1080 post, 1080×1920 story).
const INK = '#1D1B26';
const FONT = 'ui-rounded, "SF Pro Rounded", system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';

function roundRect(ctx, x, y, w, h, r, fill, stroke = INK, line = 6, shadow = 0) {
  if (shadow) { ctx.fillStyle = INK; ctx.beginPath(); ctx.roundRect(x + shadow, y + shadow, w, h, r); ctx.fill(); }
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) { ctx.lineWidth = line; ctx.strokeStyle = stroke; ctx.stroke(); }
}

function fitText(ctx, text, maxWidth, size, weight = 900) {
  let s = size;
  do { ctx.font = `${weight} ${s}px ${FONT}`; s -= 2; } while (ctx.measureText(text).width > maxWidth && s > 18);
  return text;
}

function wrapLines(ctx, text, maxWidth, maxLines) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let line = '';
  for (const w of words) {
    const t = line ? `${line} ${w}` : w;
    if (ctx.measureText(t).width > maxWidth && line) { lines.push(line); line = w; } else line = t;
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) { lines.length = maxLines; lines[maxLines - 1] += '…'; }
  return lines;
}

export async function renderResultImage(d, format = 'square') {
  const W = 1080;
  const H = format === 'story' ? 1920 : 1080;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  const story = format === 'story';

  // Background: paper + dots + colored blobs
  ctx.fillStyle = '#FFF7EC'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(29,27,38,.08)';
  for (let y = 12; y < H; y += 36) for (let x = 12; x < W; x += 36) { ctx.beginPath(); ctx.arc(x, y, 2.4, 0, 7); ctx.fill(); }
  const blob = (x, y, r, col) => { ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fillStyle = col; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = INK; ctx.stroke(); };
  blob(W - 90, story ? 260 : 120, 150, '#FFC53D');
  blob(80, H - 120, 130, '#2EC4A6');
  blob(W - 140, H - (story ? 420 : 230), 50, '#FF5B2E');

  const pad = 80;
  let y = story ? 220 : 110;

  // Brand
  ctx.fillStyle = INK; ctx.font = `900 46px ${FONT}`; ctx.textBaseline = 'alphabetic';
  roundRect(ctx, pad, y - 50, 64, 64, 18, '#FF5B2E', INK, 5);
  ctx.fillStyle = '#fff'; ctx.font = `900 40px ${FONT}`; ctx.fillText('T', pad + 20, y - 4);
  ctx.fillStyle = INK; ctx.font = `900 46px ${FONT}`; ctx.fillText('Tómbola', pad + 84, y);

  const tag = d.isDemo ? 'DEMO · DATOS FICTICIOS' : d.mode === 'test' ? 'SORTEO DE PRUEBA' : 'SORTEO DEFINITIVO';
  ctx.font = `900 26px ${FONT}`;
  const tw = ctx.measureText(tag).width + 40;
  roundRect(ctx, W - pad - tw, y - 42, tw, 54, 27, d.isDemo ? '#FFC53D' : d.mode === 'test' ? '#6C8CFF' : '#2EC4A6', INK, 4);
  ctx.fillStyle = d.mode === 'test' && !d.isDemo ? '#fff' : INK; ctx.fillText(tag, W - pad - tw + 20, y - 6);

  // Title
  y += story ? 170 : 120;
  ctx.fillStyle = INK; ctx.font = `900 ${story ? 84 : 72}px ${FONT}`;
  const winners = d.winners.filter(Boolean);
  const heading = winners.length > 1 ? '¡Ganadores!' : '¡Ganador!';
  ctx.fillText(heading, pad, y);
  if (d.title || d.prize) {
    y += 64;
    ctx.font = `700 38px ${FONT}`;
    for (const line of wrapLines(ctx, [d.title, d.prize ? `🎁 ${d.prize}` : ''].filter(Boolean).join(' · '), W - pad * 2, 2)) { ctx.fillText(line, pad, y); y += 48; }
    y -= 48;
  }

  // Winner cards
  y += story ? 80 : 50;
  const avail = (story ? H - 520 : H - 250) - y;
  const n = Math.max(1, d.winners.length);
  const cardH = Math.min(story ? 170 : 150, Math.max(64, Math.floor(avail / n) - 18));
  const shown = d.winners.slice(0, Math.max(1, Math.floor(avail / (cardH + 18))));
  y += Math.max(0, (avail - shown.length * (cardH + 18)) / (story ? 2.4 : 3)); // breathe: center the block
  shown.forEach((w, i) => {
    roundRect(ctx, pad, y, W - pad * 2, cardH, 28, w ? '#FFC53D' : '#F3EBDF', INK, 6, 10);
    const r = cardH * 0.32;
    ctx.beginPath(); ctx.arc(pad + 30 + r, y + cardH / 2, r, 0, 7); ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = INK; ctx.stroke();
    ctx.fillStyle = INK; ctx.textAlign = 'center'; ctx.font = `900 ${Math.round(r)}px ${FONT}`; ctx.fillText(String(i + 1), pad + 30 + r, y + cardH / 2 + r * 0.36);
    ctx.textAlign = 'left';
    const name = w ? `@${w}` : 'Vacante';
    fitText(ctx, name, W - pad * 2 - (60 + r * 2) - 40, Math.round(cardH * 0.42));
    ctx.fillText(name, pad + 60 + r * 2, y + cardH / 2 + cardH * 0.15);
    y += cardH + 18;
  });
  if (shown.length < d.winners.length) { ctx.font = `800 32px ${FONT}`; ctx.fillText(`y ${d.winners.length - shown.length} más…`, pad, y + 20); y += 40; }

  // Footer facts
  const fy = H - (story ? 300 : 120);
  ctx.fillStyle = INK; ctx.font = `800 32px ${FONT}`;
  const date = new Date(d.createdAt).toLocaleString('es-AR', { dateStyle: 'medium', timeStyle: 'short' });
  ctx.fillText(`${d.stats.participants.toLocaleString('es-AR')} participantes · ${date}`, pad, fy);
  ctx.font = `700 26px ui-monospace, Menlo, monospace`;
  ctx.fillStyle = '#6B6577';
  ctx.fillText(`ID ${d.id}`, pad, fy + 44);
  if (d.alternates.length && story) {
    ctx.font = `700 30px ${FONT}`; ctx.fillStyle = INK;
    const alts = wrapLines(ctx, `Suplentes: ${d.alternates.map((a) => `@${a}`).join(', ')}`, W - pad * 2, 3);
    alts.forEach((l, i) => ctx.fillText(l, pad, fy - 70 - (alts.length - 1 - i) * 40));
  }

  if (d.isDemo) {
    ctx.save();
    ctx.translate(W / 2, H / 2); ctx.rotate(-Math.PI / 7);
    ctx.font = `900 150px ${FONT}`; ctx.fillStyle = 'rgba(29,27,38,.07)'; ctx.textAlign = 'center';
    ctx.fillText('DEMO', 0, 50);
    ctx.restore();
  }
  return new Promise((resolve) => c.toBlob(resolve, 'image/png'));
}
