#!/usr/bin/env bash
# Stop hook de Claude Code: una tarea no se da por terminada si hay cambios sin
# commitear en el código de tombola y
#   1. se tocó código de producción sin agregar ni modificar ningún test, o
#   2. `npm run check` (tests unitarios/API + cobertura mínima + E2E) falla.
#
# Exit 0  → Claude puede terminar.
# Exit 2  → se bloquea el fin del turno; stderr le llega a Claude como motivo.
#
# Si el árbol no cambió desde el último `npm run check` que pasó, no se vuelve
# a correr (fingerprint en .claude/state/). Tras 3 bloqueos seguidos se deja
# terminar con un aviso visible para la persona, para no entrar en un bucle.
set -uo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
STATE="$REPO/.claude/state"
MAX_BLOCKS=3

input="$(cat || true)"
session="$(printf '%s' "$input" | jq -r '.session_id // "nosession"' 2>/dev/null || echo nosession)"
active="$(printf '%s' "$input" | jq -r '.stop_hook_active // false' 2>/dev/null || echo false)"
session="${session//[^A-Za-z0-9_-]/}"

cd "$REPO" || exit 0
git rev-parse --is-inside-work-tree >/dev/null 2>&1 || exit 0
mkdir -p "$STATE"

# Rutas que, si cambian, exigen verificación.
WATCHED=(src public scripts test e2e package.json package-lock.json playwright.config.js)

changed="$(git status --porcelain --untracked-files=all -- "${WATCHED[@]}" | cut -c4- | sed 's/^.* -> //')"
[ -z "$changed" ] && exit 0

counter="$STATE/blocks-$session"
# Un turno nuevo (no forzado por este hook) reinicia el contador de bloqueos.
[ "$active" != "true" ] && rm -f "$counter"

block() {
  local n=0
  [ -f "$counter" ] && n="$(cat "$counter" 2>/dev/null || echo 0)"
  n=$((n + 1))
  if [ "$n" -gt "$MAX_BLOCKS" ]; then
    rm -f "$counter"
    jq -n --arg m "⚠ Definition of Done NO cumplida (se dejó terminar tras $MAX_BLOCKS intentos). $1 Corré \`npm run check\` en tombola/ antes de dar el trabajo por cerrado." \
      '{systemMessage: $m}'
    exit 0
  fi
  echo "$n" > "$counter"
  {
    echo "DEFINITION OF DONE (tombola/CLAUDE.md) — no podés terminar todavía ($n/$MAX_BLOCKS):"
    echo "$1"
    [ -n "${2:-}" ] && printf '\n%s\n' "$2"
  } >&2
  exit 2
}

# --- 1. Código de producción cambiado ⇒ tiene que haber tests cambiados -------
prod="$(printf '%s\n' "$changed" | grep -E '^(src/|scripts/|public/.*\.(js|html)$)' || true)"
tests="$(printf '%s\n' "$changed" | grep -E '^(test/|e2e/)' || true)"
if [ -n "$prod" ] && [ -z "$tests" ]; then
  block "Cambió código de producción pero ningún test en test/ ni e2e/." \
"Archivos de producción modificados:
$prod

Escribí tests rigurosos que cubran el cambio (unitarios/API en test/, y E2E en e2e/
si afecta la interfaz). Si el cambio de verdad no admite test, explicáselo a la
persona y pedile confirmación en vez de intentar terminar."
fi

# --- 2. npm run check, salvo que este mismo estado ya haya pasado ------------
fingerprint="$(
  {
    git diff HEAD --binary -- "${WATCHED[@]}"
    git ls-files -z --others --exclude-standard -- "${WATCHED[@]}" \
      | xargs -0 -r sha256sum
  } | sha256sum | cut -d' ' -f1
)"

exec 9>"$STATE/check.lock"
flock 9   # si dos hooks (carpeta padre y repo) corren a la vez, el segundo espera

if [ "$(cat "$STATE/last-pass" 2>/dev/null)" = "$fingerprint" ]; then
  rm -f "$counter"
  exit 0
fi

log="$STATE/last-check.log"
if PLAYWRIGHT_HTML_OPEN=never npm run check >"$log" 2>&1; then
  echo "$fingerprint" > "$STATE/last-pass"
  rm -f "$counter"
  exit 0
fi

summary="$(grep -E '✘|✖|not ok|failing|failed|does not meet threshold|Error:' "$log" | head -40)"
block "\`npm run check\` falla. Arreglá el código o los tests (no bajes umbrales ni borres/saltees tests que corresponden)." \
"Resumen:
${summary:-(sin resumen)}

Últimas líneas ($log):
$(tail -n 40 "$log")"
