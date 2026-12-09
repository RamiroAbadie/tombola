#!/usr/bin/env node
// Independently verifies a draw from its proof file (tombola-verificacion-*.json):
// recomputes rule/participant hashes, re-runs the selection from the seed and
// checks the record hash and the hash chain of later changes.
//
//   npm run verify -- tombola-verificacion-XXXX.json
import fs from 'node:fs';
import { verifyProof, ENGINE_VERSION } from '../src/engine.js';

const file = process.argv[2];
if (!file) {
  console.error('Uso: npm run verify -- <archivo-de-verificacion.json>');
  process.exit(2);
}
const proof = JSON.parse(fs.readFileSync(file, 'utf8'));
if (proof.format !== 'tombola-proof/1' || proof.engineVersion !== ENGINE_VERSION) {
  console.error(`Formato o versión de motor no soportados (${proof.format}, v${proof.engineVersion}).`);
  process.exit(2);
}
const problems = verifyProof(proof);
const total = proof.entries.reduce((n, e) => n + e[1], 0);
console.log(`Sorteo ${proof.id} · ${proof.entries.length} participantes · ${total} oportunidades`);
console.log(`Ganadores: ${proof.winners.map((w) => `@${w}`).join(', ')}`);
if (proof.alternates.length) console.log(`Suplentes: ${proof.alternates.map((w) => `@${w}`).join(', ')}`);
if (problems.length) {
  console.error('\n✗ La verificación FALLÓ:');
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`\n✓ Verificado: hashes correctos, resultado reproducible${proof.events.length ? ` y ${proof.events.length} cambio(s) posteriores íntegros` : ''}.`);
