import { count as savedCount } from './saved.js';

const ERRORS = {
  not_configured: 'La conexión con Instagram todavía no está configurada en este servidor. Probá la demo mientras tanto.',
  denied: 'Cancelaste la conexión con Instagram. Cuando quieras, probá de nuevo.',
  state: 'La conexión expiró o no es válida. Probá de nuevo.',
  oauth: 'Instagram no pudo completar la conexión. Probá de nuevo en unos minutos.',
  permissions: 'Para sortear necesitamos permiso para leer los comentarios. Volvé a conectar y aceptá ese permiso.',
  expired: 'Tu conexión con Instagram venció o fue revocada. Volvé a conectar para seguir.',
  no_account: 'No elegiste ninguna cuenta de Instagram al conectar. Probá de nuevo y marcá tu cuenta cuando Meta te lo pida.',
  personal: 'Tu cuenta es personal. Cambiala a profesional (es gratis): mirá “Mi cuenta es personal” más abajo.',
};

const $ = (id) => document.getElementById(id);

const error = new URLSearchParams(location.search).get('error');
if (error) {
  $('alert').textContent = ERRORS[error] || ERRORS.oauth;
  $('alert').classList.remove('hidden');
  if (error === 'personal') document.querySelector('.faq details').open = true;
  history.replaceState(null, '', '/');
}

// Results saved on this device stay reachable even without a session
// (for example after the server restarted and lost its data).
const showSaved = () => {
  if (!savedCount()) return;
  const top = $('continue-top');
  top.href = '/app/draws';
  top.textContent = `📱 Mis sorteos guardados (${savedCount()})`;
  top.classList.remove('hidden');
};

fetch('/api/me', { credentials: 'same-origin' }).then((r) => r.json()).then((me) => {
  if (!me.instagramEnabled) $('not-configured').classList.remove('hidden');
  if (me.account) {
    const btn = $('connect');
    btn.textContent = me.account.kind === 'demo' ? 'Continuar con la demo' : `Continuar como @${me.account.username}`;
    btn.href = '/app';
    $('continue-top').classList.remove('hidden');
  } else showSaved();
}).catch(showSaved);

$('demo').addEventListener('click', async (e) => {
  e.currentTarget.disabled = true;
  try {
    const r = await fetch('/api/demo/start', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'tombola' }, body: '{}' });
    if (!r.ok) throw new Error();
    location.href = '/app';
  } catch {
    e.target.disabled = false;
    $('alert').textContent = 'No se pudo iniciar la demo. Probá de nuevo.';
    $('alert').classList.remove('hidden');
  }
});
