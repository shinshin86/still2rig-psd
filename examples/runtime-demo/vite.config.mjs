import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const demoRoot = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(demoRoot, '..', '..');
const localExportsDir = path.join(repoRoot, '.still2rig-psd', 'exports');

// Lets `npm run demo` use local exports when VITE_MODEL_BASE_URL=./models is set.
function localExportModelsPlugin() {
  return {
    name: 'still2rig-local-export-models',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const pathname = (request.url || '').split('?')[0];
        const match = /^\/models\/([a-z0-9._-]+\.psd)$/i.exec(pathname);
        if (!match) return next();
        const fileName = match[1];
        if (fs.existsSync(path.join(demoRoot, 'public', 'models', fileName))) return next();
        const exportCandidate = path.join(localExportsDir, fileName);
        if (!fs.existsSync(exportCandidate) || !fs.lstatSync(exportCandidate).isFile()) return next();
        response.statusCode = 200;
        response.setHeader('Content-Type', 'application/octet-stream');
        response.setHeader('Cache-Control', 'no-store');
        fs.createReadStream(exportCandidate).pipe(response);
      });
    },
  };
}

export default defineConfig({
  root: demoRoot,
  base: './',
  resolve: {
    alias: {
      'still2rig-psd-runtime': path.join(repoRoot, 'runtime', 'dist', 'index.js'),
    },
  },
  plugins: [localExportModelsPlugin()],
  build: {
    outDir: path.join(demoRoot, 'dist'),
    emptyOutDir: true,
  },
});
