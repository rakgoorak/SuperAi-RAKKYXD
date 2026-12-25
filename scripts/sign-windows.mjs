import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

/** signtool from SIGNTOOL_PATH, or from the newest Windows SDK on this computer. */
export function findSigntool(env = process.env) {
  if (env.SIGNTOOL_PATH) return env.SIGNTOOL_PATH;
  const kits = path.join(env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Windows Kits', '10', 'bin');
  const versions = existsSync(kits) ? readdirSync(kits).filter(name => /^10\./.test(name)).sort((a, b) => b.localeCompare(a, 'en', { numeric: true })) : [];
  return versions.map(name => path.join(kits, name, 'x64', 'signtool.exe')).find(file => existsSync(file)) || 'signtool.exe';
}

/** What signtool is asked to do, or undefined when no certificate is set. */
export function signArguments(file, env = process.env) {
  const thumbprint = (env.WIN_CERT_SHA1 || '').replace(/\s/g, ''), pfx = env.WIN_CERT_FILE || env.CSC_LINK, password = env.WIN_CERT_PASSWORD || env.CSC_KEY_PASSWORD;
  if (!thumbprint && !pfx) return undefined;
  if (thumbprint && !/^[0-9a-f]{40}$/i.test(thumbprint)) throw new Error('WIN_CERT_SHA1 must be the 40-character thumbprint of the certificate');
  return ['sign', '/fd', 'SHA256', '/tr', env.WIN_TIMESTAMP_URL || 'http://timestamp.digicert.com', '/td', 'SHA256',
    ...(thumbprint ? ['/sha1', thumbprint] : ['/f', pfx, ...(password ? ['/p', password] : [])]), file];
}

/**
 * Signs a Windows program with the certificate the environment names (docs/SIGNING.md). Without one it says
 * so and leaves the file as it is. A certificate that does not work stops the build: a release somebody
 * meant to sign must not go out unsigned.
 */
export function signWindows(file, env = process.env) {
  const args = signArguments(file, env);
  if (!args) { console.log(`[Security Notice] ${path.basename(file)} is not signed: Windows SmartScreen will warn about it. See docs/SIGNING.md.`); return false; }
  try { execFileSync(findSigntool(env), args, { stdio: 'inherit' }); }
  // Not the error itself: its text repeats the command with the password in it.
  catch (error) { throw new Error(`signtool could not sign ${path.basename(file)} (${error.code || `exit ${error.status}`})`); }
  console.log(`Signed ${path.basename(file)}.`);
  return true;
}
