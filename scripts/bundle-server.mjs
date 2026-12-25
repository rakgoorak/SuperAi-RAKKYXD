import path from 'node:path';
import { builtinModules } from 'node:module';
import { build } from 'esbuild';

// The studio files that something outside the server opens by name: the desktop app imports the first four,
// and AI command-line tools start BrowserMcp.js as a program of its own.
const ENTRIES = ['StudioServer', 'i18n', 'BrowserPage', 'BrowserTools', 'BrowserMcp'];
// Stay in node_modules: Electron itself, native code, and Playwright, which is loaded only when it is used.
const EXTERNAL = ['electron', '@lydell/node-pty', 'playwright-core'];
const LOADED_LATER = ['playwright-core'];
// `debug` and `ws` try these inside try/catch and do without them. The app has never shipped them.
const OPTIONAL = ['supports-color', 'bufferutil', 'utf-8-validate'];

/**
 * Joins the studio server and its packages into a few files. Windows checks each file it opens (about 20 ms
 * each the first time), and the server used to open over 200 before the window could appear.
 *
 * The parts the entries share go into files of their own (`splitting`), so there is still one copy of each:
 * the desktop app and the server must read the same language setting in i18n.js.
 */
export async function bundleServer(outdir, root = process.cwd()) {
  const source = path.join(root, 'packages', 'studio', 'dist');
  const { metafile } = await build({
    absWorkingDir: root,
    entryPoints: ENTRIES.map(name => path.join(source, `${name}.js`)),
    outdir,
    // Next to the entries: the server finds BrowserMcp.js and the client from its own folder.
    chunkNames: '[name]-[hash]',
    bundle: true, splitting: true, format: 'esm', platform: 'node', target: 'node22',
    external: EXTERNAL,
    // Express and other CommonJS packages call require() for Node's own modules.
    banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
    metafile: true, logLevel: 'warning',
  });
  // Anything else left outside would be missing from the app, and an early Playwright would bring the slow start back.
  for (const [file, output] of Object.entries(metafile.outputs)) for (const used of output.imports) {
    if (!used.external) continue;
    const name = used.path.replace(/^node:/, '');
    if (![...EXTERNAL, ...OPTIONAL, ...builtinModules].includes(name)) throw new Error(`${file} needs ${name}, which is not in the bundle`);
    if (LOADED_LATER.includes(name) && used.kind !== 'dynamic-import') throw new Error(`${file} loads ${name} at start; import it where it is used`);
  }
  return Object.keys(metafile.outputs);
}
