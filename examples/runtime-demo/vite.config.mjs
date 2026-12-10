import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const demoRoot = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(demoRoot, '..', '..');
const localExportsDir = path.join(repoRoot, '.still2rig-psd', 'exports');

function localExportModelsPlugin() {
  return {
    name: 'still2rig-local-export-models',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const pathname = (request.url || '').split('?')[0];
        const match = /^\/(models|voice)\/([a-z0-9._-]+\.(psd|wav))$/i.exec(pathname);
        if (!match) return next();
        const [, folder, fileName, extension] = match;
        if ((folder === 'models') !== (extension.toLowerCase() === 'psd')) return next();
        const publicCandidate = path.join(demoRoot, 'public', folder, fileName);
        if (fs.existsSync(publicCandidate)) return next();
        const exportDir = folder === 'models' ? localExportsDir : path.join(localExportsDir, 'voice');
        const exportCandidate = path.join(exportDir, fileName);
        if (!fs.existsSync(exportCandidate) || !fs.lstatSync(exportCandidate).isFile()) return next();
        response.statusCode = 200;
        response.setHeader('Content-Type', extension.toLowerCase() === 'wav' ? 'audio/wav' : 'application/octet-stream');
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
