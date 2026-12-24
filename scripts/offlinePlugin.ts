import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { build, type Plugin } from 'vite';
import { OFFLINE } from '../src/offline/switch.ts';

/** What index.html has in the place of the build's name. */
const PLACE = '<meta name="build" content="dev" />';

/**
 * After the app is built: names the build after its contents, writes that name
 * into index.html, and adds sw.js with the list of files to keep on the device.
 */
export function offline(): Plugin {
  let root = '';
  return {
    name: 'offline',
    apply: 'build',
    configResolved: (config) => void (root = config.root),
    async writeBundle({ dir }) {
      const files = (await readdir(dir!, { recursive: true, withFileTypes: true }))
        .filter((f) => f.isFile() && f.name !== 'sw.js')
        .map((f) => join(f.parentPath, f.name).slice(dir!.length + 1).replaceAll('\\', '/'))
        .sort();

      const worker = await build({
        configFile: false,
        root,
        publicDir: false,
        logLevel: 'warn',
        build: {
          write: false,
          target: 'es2022',
          lib: { entry: join(root, 'src/offline/worker/sw.ts'), formats: ['iife'], name: 'worker', fileName: 'sw' },
        },
      });
      const [output] = Array.isArray(worker) ? worker : [worker];
      if (!('output' in output)) throw new Error('the service worker was not built');
      const { code } = output.output[0];

      const hash = createHash('sha256').update(code);
      for (const file of files) hash.update(file).update(await readFile(join(dir!, file)));
      const name = hash.digest('hex').slice(0, 16);

      const index = join(dir!, 'index.html');
      const html = await readFile(index, 'utf8');
      if (!html.includes(PLACE)) throw new Error(`index.html needs ${PLACE}`);
      await writeFile(index, html.replace(PLACE, PLACE.replace('dev', name)));
      await writeFile(join(dir!, 'sw.js'), `self.app = ${JSON.stringify({ on: OFFLINE, build: name, files })};\n${code}`);
    },
  };
}
