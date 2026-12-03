import fs from 'node:fs';
import path from 'node:path';

const webuiRoot = path.resolve(import.meta.dirname, '..');

export function licenseNotices() {
  return {
    name: 'still2rig-license-notices',
    generateBundle() {
      for (const [fileName, source] of [
        ['licenses/Still2Rig-PSD.txt', path.join(webuiRoot, '..', 'LICENSE')],
        ['licenses/Anime2.5DRig.txt', path.join(webuiRoot, 'third-party', 'Anime2.5DRig-LICENSE.txt')],
        ['licenses/pako-zlib.txt', path.join(webuiRoot, 'third-party', 'pako-zlib-LICENSE.txt')],
        ['licenses/jpeg-decoder-NOTICE.txt', path.join(webuiRoot, 'third-party', 'jpeg-decoder-NOTICE.txt')],
        ['licenses/Apache-2.0.txt', path.join(webuiRoot, 'third-party', 'Apache-2.0.txt')],
        ['licenses/browser-helpers.txt', path.join(webuiRoot, 'third-party', 'browser-helpers-LICENSE.txt')],
      ]) {
        this.emitFile({ type: 'asset', fileName, source: fs.readFileSync(source, 'utf8') });
      }
    },
  };
}
