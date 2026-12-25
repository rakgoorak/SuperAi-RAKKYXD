import fs from 'node:fs';
import path from 'node:path';

/**
 * Full path of a program. On Windows a bare name is looked up in the working folder first, so a
 * `git.exe` lying in a project would run in place of the real one.
 */
export function programPath(name: string): string {
  if (process.platform !== 'win32') return name;
  const system = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
  if (name === 'powershell') return path.join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  if (name === 'taskkill') return path.join(system, 'taskkill.exe');
  for (const entry of (process.env.PATH || process.env.Path || '').split(path.delimiter)) {
    const candidate = path.join(entry.replace(/^"|"$/g, ''), `${name}.exe`);
    if (path.isAbsolute(candidate) && fs.existsSync(candidate)) return candidate;
  }
  throw new Error(`${name} is not installed or not in PATH`);
}
