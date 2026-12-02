import { defineConfig } from 'vite';
import { licenseNotices } from '../webui/build/license-notices.mjs';

export default defineConfig({
  publicDir: false,
  build: {
    lib: { entry: 'src/index.ts', formats: ['es'], fileName: () => 'index.js' },
    license: { fileName: 'licenses/dependencies.md' },
    rolldownOptions: { plugins: [licenseNotices()] },
  },
});
