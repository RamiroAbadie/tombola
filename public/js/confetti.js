// Lightweight canvas confetti (no dependencies).
const COLORS = ['#FF5B2E', '#FFC53D', '#2EC4A6', '#6C8CFF', '#FFB4C6', '#FFFFFF'];

export function createConfetti(canvas) {
  const ctx = canvas.getContext('2d');
  let parts = [];
  let raf = 0;
  const resize = () => {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = canvas.clientWidth * dpr;
    canvas.height = canvas.clientHeight * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  resize();
  window.addEventListener('resize', resize);

  function frame() {
    ctx.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight);
    parts = parts.filter((p) => p.y < canvas.clientHeight + 40 && p.life-- > 0);
    for (const p of parts) {
      p.vy += 0.18; p.vx *= 0.992; p.vy *= 0.992;
      p.x += p.vx; p.y += p.vy; p.rot += p.vr;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      if (p.round) { ctx.beginPath(); ctx.arc(0, 0, p.size / 2, 0, Math.PI * 2); ctx.fill(); }
      else ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2 * Math.abs(Math.cos(p.rot * 2)) + 1);
      ctx.restore();
    }
    raf = parts.length ? requestAnimationFrame(frame) : 0;
  }

  return {
    burst(x = canvas.clientWidth / 2, y = canvas.clientHeight / 2, count = 160, spread = 1) {
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) count = Math.min(count, 30);
      for (let i = 0; i < count; i++) {
        const a = Math.random() * Math.PI * 2;
        const v = (4 + Math.random() * 9) * spread;
        parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 6, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.3,
          size: 6 + Math.random() * 8, color: COLORS[i % COLORS.length], round: Math.random() < 0.25, life: 260 + Math.random() * 120 });
      }
      if (!raf) raf = requestAnimationFrame(frame);
    },
    rain(count = 120) {
      for (let i = 0; i < count; i++) {
        parts.push({ x: Math.random() * canvas.clientWidth, y: -20 - Math.random() * canvas.clientHeight * 0.5, vx: (Math.random() - 0.5) * 2, vy: 2 + Math.random() * 3,
          rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.2, size: 6 + Math.random() * 8, color: COLORS[i % COLORS.length], round: Math.random() < 0.2, life: 600 });
      }
      if (!raf) raf = requestAnimationFrame(frame);
    },
    destroy() { cancelAnimationFrame(raf); window.removeEventListener('resize', resize); parts = []; },
  };
}
