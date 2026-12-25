import path from 'node:path';

const FOLDER: Record<string, string> = { powershell: path.join('WindowsPowerShell', 'v1.0') };

/**
 * Full path of a program that belongs to Windows (its bare name elsewhere). Windows looks for a bare
 * name in the working folder first, and that is the user's project: a file named like it would run.
 */
export function systemProgram(name: 'cmd' | 'powershell' | 'taskkill' | 'tar'): string {
  if (process.platform !== 'win32') return name;
  return path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', FOLDER[name] || '', `${name}.exe`);
}
