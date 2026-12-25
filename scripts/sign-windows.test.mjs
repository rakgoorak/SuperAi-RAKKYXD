import test from 'node:test';
import assert from 'node:assert/strict';
import { signArguments, signWindows } from './sign-windows.mjs';

test('no certificate: nothing is signed and the build goes on', () => {
  assert.equal(signArguments('app.exe', {}), undefined);
  assert.equal(signWindows('app.exe', {}), false);
});

test('a certificate from the Windows store or from a file', () => {
  const thumbprint = 'ab'.repeat(20);
  assert.deepEqual(signArguments('app.exe', { WIN_CERT_SHA1: ` ${thumbprint} `, WIN_CERT_FILE: 'old.pfx' }).slice(-3), ['/sha1', thumbprint, 'app.exe']);
  assert.deepEqual(signArguments('app.exe', { WIN_CERT_FILE: 'my.pfx', WIN_CERT_PASSWORD: 'secret' }).slice(-5), ['/f', 'my.pfx', '/p', 'secret', 'app.exe']);
  assert.throws(() => signArguments('app.exe', { WIN_CERT_SHA1: 'not one' }), /thumbprint/);
});

test('a certificate that does not work stops the build without showing its password', () => {
  assert.throws(() => signWindows('app.exe', { WIN_CERT_FILE: 'my.pfx', WIN_CERT_PASSWORD: 'secret', SIGNTOOL_PATH: 'no-such-signtool.exe' }),
    error => /could not sign app\.exe/.test(error.message) && !/secret/.test(error.message));
});
