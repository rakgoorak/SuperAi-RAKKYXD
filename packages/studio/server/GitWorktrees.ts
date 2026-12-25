import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import { gitEnv, gitLookEnv, gitProgram } from './SafeGit.js';
import { tr } from './i18n.js';

const exec = promisify(execFile);

export interface WorktreeInfo {
  path: string;
  branch: string;
  commit: string;
  isMain: boolean;
  isCurrent: boolean;
  relativeDir: string;
}

export interface MergeWorktreeResult {
  success: boolean;
  commit?: string;
  deleted?: boolean;
  conflict?: boolean;
  conflictingFiles?: string[];
  error?: string;
}

const READS = new Set(['status', 'rev-parse', 'show-ref', 'for-each-ref']);
async function git(root: string, args: string[]): Promise<string> {
  const reads = READS.has(args[0]) || (args[0] === 'worktree' && args[1] === 'list');
  const result = await exec(gitProgram(), ['--no-pager', ...args], {
    cwd: root,
    env: reads ? await gitLookEnv(root) : gitEnv(),
    timeout: 15000,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
  });
  return result.stdout;
}

/**
 * List all active git worktrees for the repository.
 */
export async function listWorktrees(root: string): Promise<WorktreeInfo[]> {
  const output = await git(root, ['worktree', 'list', '--porcelain']);
  const blocks = output.split(/\r?\n\r?\n/).filter(b => b.trim().length > 0);
  const currentNorm = path.resolve(root);

  const worktrees: WorktreeInfo[] = [];

  for (let i = 0; i < blocks.length; i++) {
    const lines = blocks[i].split(/\r?\n/);
    let wtPath = '';
    let commit = '';
    let branch = '';

    for (const line of lines) {
      if (line.startsWith('worktree ')) {
        wtPath = line.slice(9).trim();
      } else if (line.startsWith('HEAD ')) {
        commit = line.slice(5).trim();
      } else if (line.startsWith('branch refs/heads/')) {
        branch = line.slice(18).trim();
      } else if (line.startsWith('branch ')) {
        branch = line.slice(7).trim();
      } else if (line === 'detached') {
        branch = '(detached)';
      }
    }

    if (!wtPath) continue;

    const resolvedPath = path.resolve(wtPath);
    const isMain = i === 0;
    const isCurrent = resolvedPath === currentNorm;

    worktrees.push({
      path: resolvedPath,
      branch: branch || '(unknown)',
      commit: commit.slice(0, 8),
      isMain,
      isCurrent,
      relativeDir: isMain ? '.' : path.basename(resolvedPath),
    });
  }

  // If none was marked current (e.g. root was a subfolder), check if root is inside one
  if (!worktrees.some(w => w.isCurrent) && worktrees.length > 0) {
    const inside = worktrees.find(w => currentNorm.startsWith(w.path));
    if (inside) inside.isCurrent = true;
    else worktrees[0].isCurrent = true;
  }

  return worktrees;
}

/**
 * Creates an isolated git worktree under `.worktrees/<branch>`.
 * Automatically ensures `.worktrees` is in `.gitignore` of the main project.
 */
export async function createWorktree(root: string, branch: string): Promise<WorktreeInfo> {
  const cleanBranch = branch.trim();
  if (!cleanBranch || !/^[a-zA-Z0-9_\-\.\/]+$/.test(cleanBranch) || cleanBranch.includes('..') || /^[/-]/.test(cleanBranch)) {
    throw new Error(tr("ชื่อ Branch ไม่ถูกต้อง (ต้องเป็นตัวอักษร ตัวเลข หรือขีดกลาง)"));
  }

  const worktrees = await listWorktrees(root);
  const mainWt = worktrees.find(w => w.isMain) || worktrees[0];
  const mainRoot = mainWt ? mainWt.path : root;

  // 1. Auto-gitignore guard
  const gitignorePath = path.join(mainRoot, '.gitignore');
  try {
    const content = await fs.readFile(gitignorePath, 'utf8');
    if (!/(?:^|\r?\n)\.worktrees\/?(?:\r?\n|$)/.test(content)) {
      await fs.appendFile(gitignorePath, `${content.endsWith('\n') ? '' : '\n'}.worktrees\n`, 'utf8');
      await commitIgnore(mainRoot);
    }
  } catch (err: any) {
    if (err.code === 'ENOENT') {
      await fs.writeFile(gitignorePath, '.worktrees\n', 'utf8');
      await commitIgnore(mainRoot);
    }
  }

  // 2. Setup target worktree path
  const folderName = cleanBranch.replace(/\//g, '-');
  const targetDir = path.join(mainRoot, '.worktrees', folderName);
  await fs.mkdir(path.dirname(targetDir), { recursive: true });

  // 3. Add worktree
  const branchExists = await git(mainRoot, ['show-ref', '--verify', `refs/heads/${cleanBranch}`]).then(() => true, () => false);
  if (branchExists) {
    await git(mainRoot, ['worktree', 'add', targetDir, cleanBranch]);
  } else {
    await git(mainRoot, ['worktree', 'add', targetDir, '-b', cleanBranch]);
  }

  const updatedList = await listWorktrees(mainRoot);
  const created = updatedList.find(w => path.resolve(w.path) === path.resolve(targetDir));
  if (!created) {
    throw new Error(tr`สร้าง Worktree สำเร็จที่ ${targetDir} แต่ไม่สามารถอ่านข้อมูลได้`);
  }
  return created;
}

/**
 * Safely merges a worktree branch into the target branch (default: main).
 * Pre-checks for conflicts and aborts cleanly without leaving unmerged index state if conflict occurs.
 */
export async function mergeWorktree(
  root: string,
  sourceBranch: string,
  targetBranch: string = 'main',
  deleteAfter: boolean = false
): Promise<MergeWorktreeResult> {
  // Git would read such a name as an option.
  if ([sourceBranch, targetBranch].some(name => name.startsWith('-'))) throw new Error(tr("ชื่อ Branch ไม่ถูกต้อง (ต้องเป็นตัวอักษร ตัวเลข หรือขีดกลาง)"));
  const worktrees = await listWorktrees(root);
  const mainWt = worktrees.find(w => w.isMain) || worktrees[0];
  if (!mainWt) throw new Error(tr("ไม่พบโฟลเดอร์หลักของโปรเจกต์"));
  const mainRoot = mainWt.path;

  // A merge only takes what is committed: work still uncommitted in the worktree would be left out,
  // and lost for good when the worktree is deleted afterwards.
  const sourceWt = worktrees.find(w => w.branch === sourceBranch);
  if (sourceWt) await requireSaved(sourceWt);

  // Check that main working tree is clean (auto-commit .gitignore if needed)
  const statusRaw = (await git(mainRoot, ['status', '--porcelain'])).trim();
  const statusLines = statusRaw ? statusRaw.split(/\r?\n/).filter(Boolean) : [];
  const ignoreOnly = (line: string) => line.slice(2).trim() === '.gitignore';
  if (statusLines.some(ignoreOnly)) await commitIgnore(mainRoot);
  const dirtyFiles = statusLines.filter(line => !ignoreOnly(line));
  if (dirtyFiles.length > 0) {
    throw new Error(tr("โฟลเดอร์หลัก (main) มีไฟล์ที่ยังไม่ได้บันทึกหรือ commit กรุณาจัดเก็บก่อนรวมโค้ด"));
  }

  // Ensure mainRoot is on targetBranch
  const currentBranch = (await git(mainRoot, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
  if (currentBranch !== targetBranch) {
    await git(mainRoot, ['checkout', targetBranch]);
  }

  // Attempt merge
  try {
    await git(mainRoot, [
      'merge',
      '--no-ff',
      sourceBranch,
      '-m',
      `Merge worktree branch '${sourceBranch}' into ${targetBranch}`,
    ]);
  } catch {
    // Conflict or merge failure
    const statusAfter = (await git(mainRoot, ['status', '--porcelain']).catch(() => '')).trim();
    const conflictingFiles = statusAfter
      .split(/\r?\n/)
      .filter(l => /^(UU|AA|UD|DU|DD|AU|UA)\s/.test(l))
      .map(l => l.slice(3).trim());

    // Abort cleanly
    await git(mainRoot, ['merge', '--abort']).catch(() => {});

    return {
      success: false,
      conflict: true,
      conflictingFiles: conflictingFiles.length ? conflictingFiles : [tr("(ตรวจพบข้อขัดแย้งในการรวมไฟล์)")],
      error: tr`เกิดข้อขัดแย้งในการรวมโค้ด (Merge Conflict) ในไฟล์: ${conflictingFiles.join(', ')}`,
    };
  }

  const commit = (await git(mainRoot, ['rev-parse', '--short', 'HEAD'])).trim();
  let deleted = false;

  if (deleteAfter) {
    if (sourceWt) {
      try {
        await removeWorktree(mainRoot, sourceWt.path, true);
        deleted = true;
      } catch (e: any) {
        console.warn(`[GitWorktree] Auto-remove failed for ${sourceWt.path}:`, e.message);
      }
    }
  }

  return {
    success: true,
    commit,
    deleted,
  };
}

/** Commit only .gitignore: whatever the user has staged stays staged. */
async function commitIgnore(mainRoot: string) {
  await git(mainRoot, ['add', '--', '.gitignore']).catch(() => {});
  await git(mainRoot, ['commit', '-m', 'chore: ignore .worktrees directory', '--', '.gitignore']).catch(() => {});
}

/** Files in a worktree that are not committed yet. */
async function unsavedFiles(worktreePath: string): Promise<string[]> {
  const status = await git(worktreePath, ['status', '--porcelain', '--untracked-files=all']);
  return status.split(/\r?\n/).filter(Boolean).map(line => line.slice(3).trim());
}

async function requireSaved(worktree: WorktreeInfo) {
  const files = await unsavedFiles(worktree.path);
  if (files.length) throw new Error(tr`Worktree "${worktree.branch}" มี ${files.length} ไฟล์ที่ยังไม่ได้ commit (เช่น ${files.slice(0, 3).join(', ')}) กรุณา commit ก่อนรวมโค้ด เพื่อไม่ให้งานหาย`);
}

/** Thrown when deleting a worktree would lose work; the user can confirm and delete anyway. */
export class WorktreeLossError extends Error { readonly code = 'worktree-has-work'; }

/**
 * Removes a git worktree and optionally deletes its local branch. Refuses while it holds work that
 * exists nowhere else (uncommitted files, commits not merged anywhere) unless `discardWork` is set.
 */
export async function removeWorktree(root: string, worktreePath: string, deleteBranch: boolean = false, discardWork: boolean = false): Promise<boolean> {
  const worktrees = await listWorktrees(root);
  const mainWt = worktrees.find(w => w.isMain) || worktrees[0];
  const mainRoot = mainWt ? mainWt.path : root;
  const targetWt = worktrees.find(w => path.resolve(w.path) === path.resolve(worktreePath));

  if (!targetWt || targetWt.isMain) throw new Error(tr("ไม่พบ Worktree นี้ในโปรเจกต์"));
  const dropBranch = deleteBranch && !/^\(/.test(targetWt.branch) && !['main', 'master'].includes(targetWt.branch);

  if (!discardWork) {
    // The folder can already be gone (deleted by hand): then only the branch can still hold work.
    const files = await fs.access(targetWt.path).then(() => unsavedFiles(targetWt.path), () => []);
    const elsewhere = dropBranch
      ? (await git(mainRoot, ['for-each-ref', '--format=%(refname)', `--contains=${targetWt.commit}`, 'refs/heads', 'refs/remotes'])).split(/\r?\n/).filter(ref => ref && ref !== `refs/heads/${targetWt.branch}`)
      : ['kept'];
    const losses = [...(files.length ? [tr`${files.length} ไฟล์ที่ยังไม่ได้ commit`] : []), ...(elsewhere.length ? [] : [tr("commit ที่ยังไม่ได้รวมเข้า branch อื่น")])];
    if (losses.length) throw new WorktreeLossError(tr`Worktree "${targetWt.branch}" ยังมี${losses.join(tr(" และ "))} ถ้าลบตอนนี้งานนี้จะหายถาวร`);
  }

  await git(mainRoot, ['worktree', 'remove', '--force', targetWt.path]);
  if (dropBranch) await git(mainRoot, ['branch', '-D', '--', targetWt.branch]).catch(() => {});

  return true;
}
