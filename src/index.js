import os from 'node:os';
import { loadEnvConfig } from './config.js';
import { createApp } from './server.js';

function getLanIp() {
  const interfaces = os.networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    for (const addr of entries || []) {
      if (addr.family === 'IPv4' && !addr.internal) {
        return addr.address;
      }
    }
  }
  return '127.0.0.1';
}

const envConfig = loadEnvConfig();
const app = createApp({ envConfig });

app.listen(envConfig.port, envConfig.host, () => {
  const lanIp = getLanIp();
  const base = envConfig.addonUrl || `http://${lanIp}:${envConfig.port}`;
  console.log(`CamSoda Nuvio Addon running on http://${envConfig.host}:${envConfig.port}`);
  console.log(`Configure UI : ${base}/configure`);
  console.log(`Manifest URL : ${base}/manifest.json`);
});
