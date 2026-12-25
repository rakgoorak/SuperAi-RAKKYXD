// Decides whether a UI bundle built from this commit may go to the apps already installed (client-ota.yml).
// They load a new UI by themselves but keep the server and desktop code of their release, so the UI may only
// go out while everything else in the app is still what that release shipped.
//   node scripts/client-ota-check.mjs <release tag>
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const CLIENT = 'packages/studio/client/';
const TESTS = /(^|\/)test\/|\.test\.[cm]?[jt]sx?$/;
/** Outside packages/: the dependencies, and what compiles the app and puts it together. */
export const APP_FILES = [
  'package.json', 'package-lock.json', 'tsconfig.base.json',
  'scripts/bundle-server.mjs', 'scripts/stage-app.mjs', 'scripts/package-release.mjs', 'scripts/entitlements.mac.plist',
];

/** Whether an installed app has this file, or was built from it, and a UI bundle does not replace it. */
export function shipsOutsideClient(file) {
  if (file.startsWith(CLIENT) || TESTS.test(file)) return false;
  return file.startsWith('packages/') || APP_FILES.includes(file);
}

function git(root, ...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
}

function tagCommit(root, tag) {
  try { return git(root, 'rev-parse', '--verify', '--quiet', '--end-of-options', `refs/tags/${tag}^{commit}`).trim(); }
  // Exit code 1 is git's "no such tag". Anything else is a broken checkout and stops the workflow.
  catch (error) { if (error.status === 1) return ''; throw error; }
}

/** A package.json without its npm scripts, which no installed app runs. */
function packageAt(root, commit, file) {
  const { scripts, ...rest } = JSON.parse(git(root, 'show', `${commit}:${file}`));
  return JSON.stringify(rest);
}

/** The files of the app outside the client that differ between two commits. */
export function changedAppFiles(root, from, to = 'HEAD') {
  // Without --no-renames a file moved from the server to the client shows only its new place.
  const fields = git(root, 'diff', '--name-status', '--no-renames', '-z', from, to, '--').split('\0');
  const changed = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const [status, file] = [fields[i], fields[i + 1]];
    if (!shipsOutsideClient(file)) continue;
    if (status === 'M' && path.posix.basename(file) === 'package.json' && packageAt(root, from, file) === packageAt(root, to, file)) continue;
    changed.push(file);
  }
  return changed;
}

/** ignoreServerChanges: a person looked at the changes and knows that the UI works with the older server. */
export function checkClientOta({ root = process.cwd(), target, ignoreServerChanges = false }) {
  const { version } = JSON.parse(git(root, 'show', 'HEAD:package.json'));
  if (target !== `v${version}`) return { publish: false, changed: [], reason: `the release is ${target} and this UI is for v${version}` };
  const release = tagCommit(root, target);
  if (!release) return { publish: false, changed: [], reason: `the tag ${target} is not in this repository, so nothing shows what its apps run` };
  const changed = changedAppFiles(root, release);
  if (!changed.length) return { publish: true, changed, reason: `only the UI changed since ${target}` };
  const names = changed.slice(0, 5).join(', ') + (changed.length > 5 ? ` and ${changed.length - 5} more` : '');
  if (ignoreServerChanges) return { publish: true, changed, reason: `ignore_server_changes is set. Apps of ${target} keep their older version of ${names}` };
  return { publish: false, changed, reason: `apps of ${target} would keep their older version of ${names}. This UI goes out with the next release` };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const target = process.argv[2];
  if (!target) throw new Error('Usage: node scripts/client-ota-check.mjs <release tag>');
  const { publish, changed, reason } = checkClientOta({ target, ignoreServerChanges: process.env.IGNORE_SERVER_CHANGES === 'true' });
  if (changed.length) console.log(`Changed outside the UI since ${target}:\n${changed.map(file => `- ${file}`).join('\n')}`);
  const message = `${publish ? `Publishing the UI to ${target}` : 'Skipping the UI update'}: ${reason}.`;
  console.log(`::${publish && changed.length ? 'warning' : 'notice'}::${message.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')}`);
  if (publish && process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `publish=true\ntag=${target}\n`);
}
