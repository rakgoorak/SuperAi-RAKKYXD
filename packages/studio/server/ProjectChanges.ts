import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { isUtf8 } from 'node:buffer';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { gitEnv, gitLookEnv, gitProgram } from './SafeGit.js';
import { tr } from './i18n.js';

const exec = promisify(execFile);

/** Commands that only read run without anything the folder's own Git settings would start. */
const READS = new Set(['rev-parse', 'diff', 'ls-files', 'show']);
async function git(root: string, args: string[]) {
  return (await exec(gitProgram(), ['--no-pager', ...args], { cwd: root, env: READS.has(args[0]) ? await gitLookEnv(root) : gitEnv(), timeout: 10000, maxBuffer: 2 * 1024 * 1024, windowsHide: true })).stdout;
}

export async function projectChanges(root: string) {
  await git(root, ['rev-parse', '--show-toplevel']);
  const head = await git(root, ['rev-parse', '--verify', 'HEAD']).then(() => true, () => false);
  const changed = await git(root, head ? ['diff', '--no-ext-diff', '--no-textconv', '--relative', '--name-only', '-z', 'HEAD', '--'] : ['ls-files', '-z', '--cached']);
  const others = await git(root, ['ls-files', '--others', '--exclude-standard', '-z']);
  const files = [...new Set((changed + others).split('\0').filter(Boolean))];
  return { files: files.slice(0, 200), truncated: files.length > 200 };
}

async function validateProjectTarget(root: string, name: string) {
  if (!name || typeof name !== 'string' || name.includes('\0') || path.isAbsolute(name)) throw new Error(tr("ที่อยู่ไฟล์ไม่ถูกต้อง"));
  const base = await fs.realpath(root);
  const target = path.resolve(base, name);
  const inside = (file: string) => { const rel = path.relative(base, file); return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel); };
  if (!inside(target)) throw new Error(tr("ไฟล์ต้องอยู่ในโปรเจกต์นี้"));
  const real = await fs.realpath(target).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
  // For deleted files or new files, validate their existing parent to exclude directory symlinks too.
  let ancestor = path.dirname(target);
  let resolved = real;
  while (!resolved) {
    resolved = await fs.realpath(ancestor).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
    if (ancestor === path.dirname(ancestor) && !resolved) throw new Error(tr("ไม่พบโฟลเดอร์โปรเจกต์"));
    ancestor = path.dirname(ancestor);
  }
  if (!inside(resolved)) throw new Error(tr("ไฟล์ต้องอยู่ในโปรเจกต์นี้"));
  return { base, target, real };
}

export async function projectFile(root: string, name: string) {
  const { base, target, real } = await validateProjectTarget(root, name);
  let content = '';
  if (real) {
    const stat = await fs.stat(real);
    if (!stat.isFile() || stat.size > 256 * 1024) throw new Error(tr("แสดงได้เฉพาะไฟล์ข้อความไม่เกิน 256 KB"));
    const bytes = await fs.readFile(real);
    if (bytes.includes(0)) throw new Error(tr("ไฟล์ไบนารีไม่รองรับการแสดงข้อความ"));
    content = bytes.toString('utf8');
  }
  const head = await git(base, ['rev-parse', '--verify', 'HEAD']).then(() => true, () => false);
  const gitPath = name.split(path.sep).join('/');
  const originalContent = head
    ? await git(base, ['show', `HEAD:${gitPath}`]).catch(() => '')
    : '';
  const diff = await git(base, ['diff', '--no-ext-diff', '--no-textconv', 'HEAD', '--', target]).catch(() => '');
  return { name, content, originalContent, diff, deleted: !real };
}

export async function stageFile(root: string, name: string): Promise<boolean> {
  const { base, target } = await validateProjectTarget(root, name);
  await git(base, ['add', '--', target]);
  return true;
}

export async function unstageFile(root: string, name: string): Promise<boolean> {
  const { base, target } = await validateProjectTarget(root, name);
  try {
    await git(base, ['restore', '--staged', '--', target]);
  } catch {
    await git(base, ['rm', '--cached', '--', target]);
  }
  return true;
}

export async function discardFile(root: string, name: string): Promise<boolean> {
  const { base, target } = await validateProjectTarget(root, name);
  try {
    await git(base, ['checkout', 'HEAD', '--', target]);
  } catch {
    try {
      await git(base, ['rm', '-f', '--', target]);
    } catch {
      await fs.unlink(target).catch(() => {});
    }
  }
  return true;
}

export const discardFileChanges = discardFile;

/** The file on disk is not the one the user opened (an AI or another program wrote it since). */
export class FileChangedError extends Error {}

/**
 * Save text from the in-app editor. `openedHash` is the SHA-256 of the text as it was opened: when the
 * file changed since, nothing is written. The file keeps its line endings and byte-order mark, which
 * the browser's text box drops, and a file that is not UTF-8 is refused (saving would damage it).
 */
export async function saveProjectFile(root: string, name: string, content: string, openedHash?: string): Promise<boolean> {
  if (typeof content !== 'string') throw new Error(tr("ข้อมูลไฟล์ไม่ถูกต้อง"));
  const { target } = await validateProjectTarget(root, name);
  const bytes = await fs.readFile(target).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
  if (!bytes && openedHash) throw new FileChangedError(tr("ไฟล์นี้ถูกลบหรือย้ายไปแล้วหลังจากที่คุณเปิด"));
  if (bytes) {
    if (!isUtf8(bytes)) throw new Error(tr("ไฟล์นี้ไม่ได้เข้ารหัสแบบ UTF-8 บันทึกจากที่นี่จะทำให้ตัวอักษรเสีย กรุณาแก้ด้วยโปรแกรมอื่น"));
    const text = bytes.toString('utf8'), bom = text.startsWith('\ufeff');
    const current = bom ? text.slice(1) : text;
    if (openedHash && createHash('sha256').update(current, 'utf8').digest('hex') !== openedHash)
      throw new FileChangedError(tr("ไฟล์นี้ถูกแก้โดย AI หรือโปรแกรมอื่นหลังจากที่คุณเปิด"));
    if (current.includes('\r\n') && !content.includes('\r')) content = content.replace(/\n/g, '\r\n');
    if (bom && !content.startsWith('\ufeff')) content = `\ufeff${content}`;
  }
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, content, 'utf8');
  return true;
}

/** The sections ("hunks") of a unified diff: the file header lines, then one block per `@@`. */
export function diffHunks(diff: string): { header: string; hunks: string[] } {
  const lines = diff.replace(/\r\n/g, '\n').split('\n');
  const first = lines.findIndex((line) => line.startsWith('@@'));
  if (first < 0) return { header: diff, hunks: [] };
  const hunks: string[] = [];
  let current: string[] = [];
  for (const line of lines.slice(first)) {
    if (line.startsWith('@@') && current.length) { hunks.push(current.join('\n')); current = []; }
    if (line || current.length) current.push(line);
  }
  if (current.length) hunks.push(current.join('\n').replace(/\n+$/, ''));
  return { header: lines.slice(0, first).join('\n'), hunks };
}

/**
 * Undo one section of a file's changes against HEAD (the rest stays). `hunk` is the section's text
 * as shown; if the file changed since, nothing is touched and the caller refreshes.
 */
export async function revertHunk(root: string, name: string, index: number, hunk: string): Promise<boolean> {
  const { base, target } = await validateProjectTarget(root, name);
  const diff = await git(base, ['diff', '--no-ext-diff', '--no-textconv', '--no-color', 'HEAD', '--', target]);
  const { header, hunks } = diffHunks(diff);
  const norm = (text: string) => text.replace(/\r\n/g, '\n').replace(/\n+$/, '');
  if (!Number.isInteger(index) || index < 0 || index >= hunks.length || norm(hunks[index]) !== norm(hunk))
    throw new Error(tr("ไฟล์เปลี่ยนไปแล้ว กรุณาโหลดใหม่แล้วลองอีกครั้ง"));
  const patchFile = path.join(await fs.mkdtemp(path.join((await import('node:os')).tmpdir(), 'superai-hunk-')), 'undo.patch');
  try {
    await fs.writeFile(patchFile, `${header}\n${hunks[index]}\n`);
    await git(base, ['apply', '-R', '--whitespace=nowarn', patchFile]);
  } finally {
    await fs.rm(path.dirname(patchFile), { recursive: true, force: true }).catch(() => {});
  }
  return true;
}
