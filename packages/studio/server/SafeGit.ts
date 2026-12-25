import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { cliEnv, findExecutable } from './CliCatalog.js';
import { tr } from './i18n.js';

const exec = promisify(execFile);

/** The Git program's full path. With a bare "git" Windows would run a git.exe lying in the project folder. */
export function gitProgram(): string {
  const found = findExecutable('git');
  if (!found) throw new Error(tr("ไม่พบ Git ในเครื่อง ติดตั้งได้ที่ เชื่อมต่อ AI"));
  return found;
}

/** Settings as environment variables: they win over the repository's own, whatever their names contain. */
function settings(values: [string, string][], base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const first = Number(base.GIT_CONFIG_COUNT) || 0, env: NodeJS.ProcessEnv = { GIT_CONFIG_COUNT: String(first + values.length) };
  values.forEach(([key, value], index) => { env[`GIT_CONFIG_KEY_${first + index}`] = key; env[`GIT_CONFIG_VALUE_${first + index}`] = value; });
  return env;
}
/** A file watcher named by the repository is a program Git starts on every command. */
const NO_WATCHER: [string, string] = ['core.fsmonitor', 'false'];

/** For something the user asked for (stage, commit, merge) and for checkpoints. */
export function gitEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env, ...cliEnv() };
  return { ...env, ...settings([NO_WATCHER], env) };
}

// Filters people set up per repository; anything else there is a program the folder brought along.
const KNOWN_FILTER = /^"?git-(lfs|crypt|annex)"?( [\w%" .=-]*)?$/;
const looks = new Map<string, { at: number; env: Promise<NodeJS.ProcessEnv> }>();

/**
 * For what the app reads on its own (branch, changed files, diffs). A folder can bring its own .git
 * with settings that start programs; opening it here must not run them, so these are switched off.
 * It also takes no locks, so a commit the AI makes at the same moment is not disturbed.
 */
export function gitLookEnv(cwd: string): Promise<NodeJS.ProcessEnv> {
  const known = looks.get(cwd);
  if (known && Date.now() - known.at < 10_000) return known.env;
  const env = (async () => {
    const base = { ...process.env, ...cliEnv() }, off: [string, string][] = [NO_WATCHER, ['log.showSignature', 'false']];
    try {
      // Reading the settings starts nothing. Entries come as: scope NUL key LF value NUL.
      const { stdout } = await exec(gitProgram(), ['config', '--show-scope', '--list', '-z'], { cwd, env: base, windowsHide: true, timeout: 5000, maxBuffer: 1024 * 1024 });
      const parts = stdout.split('\0');
      for (let i = 0; i + 1 < parts.length; i += 2) {
        const at = parts[i + 1].indexOf('\n'), key = at < 0 ? parts[i + 1] : parts[i + 1].slice(0, at), value = at < 0 ? '' : parts[i + 1].slice(at + 1);
        if (!['local', 'worktree'].includes(parts[i])) continue;
        const filter = /^filter\.([^]*)\.(clean|smudge|process)$/.exec(key);
        if (filter && value && !KNOWN_FILTER.test(value)) off.push([key, ''], [`filter.${filter[1]}.required`, 'false']);
      }
    } catch { /* no repository here, or no Git: the command itself says so */ }
    return { ...base, ...settings(off, base), GIT_OPTIONAL_LOCKS: '0' };
  })();
  if (looks.size > 200) looks.clear();
  looks.set(cwd, { at: Date.now(), env });
  return env;
}
