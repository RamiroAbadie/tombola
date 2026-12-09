import { loadConfig } from './config.js';
import { createApp } from './app.js';

const config = loadConfig();
const { server, db } = createApp(config);

server.listen(config.port, config.host, () => {
  console.log(`Tómbola escuchando en ${config.baseUrl}`);
  if (!config.instagram.enabled) console.log('Instagram no está configurado: solo el modo demo está disponible (ver README).');
});

const shutdown = () => server.close(() => { db.close(); process.exit(0); });
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
