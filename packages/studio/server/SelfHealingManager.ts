import { execFile, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { cliEnv } from './CliCatalog.js';
import { replyLanguageRule, tr } from './i18n.js';
import { onEnded } from './ProcessEnd.js';
import { systemProgram } from './SystemPrograms.js';

export interface VerificationResult {
  passed: boolean;
  exitCode: number;
  command: string;
  output: string;
  failureSummary: string;
  durationMs: number;
  /** Not finished, so neither passed nor failed: it ran too long, or the user stopped it. */
  stopped?: 'timeout' | 'cancelled';
}

export interface SelfHealAttempt {
  attempt: number;
  verification: VerificationResult;
  fixPrompt?: string;
  fixedAt?: number;
}

export interface SelfHealResult {
  success: boolean;
  command: string;
  totalAttempts: number;
  attempts: SelfHealAttempt[];
  error?: string;
}

/** Detects default verification or test command based on project type. */
export async function detectVerificationCommand(cwd: string): Promise<string> {
  // 1. Node.js (package.json)
  const pkgPath = path.join(cwd, 'package.json');
  if (fsSync.existsSync(pkgPath)) {
    try {
      const content = await fs.readFile(pkgPath, 'utf8');
      const pkg = JSON.parse(content);
      const scripts = pkg.scripts || {};
      if (scripts.test && !scripts.test.includes('no test specified')) {
        return 'npm test';
      }
      if (scripts.build) {
        return 'npm run build';
      }
      if (scripts.check || scripts.typecheck) {
        return scripts.check ? 'npm run check' : 'npm run typecheck';
      }
    } catch {}
  }

  // 2. Python
  if (fsSync.existsSync(path.join(cwd, 'pytest.ini')) || fsSync.existsSync(path.join(cwd, 'conftest.py')) || fsSync.existsSync(path.join(cwd, 'pyproject.toml'))) {
    return 'pytest';
  }

  // 3. Rust
  if (fsSync.existsSync(path.join(cwd, 'Cargo.toml'))) {
    return 'cargo test';
  }

  // 4. Go
  if (fsSync.existsSync(path.join(cwd, 'go.mod'))) {
    return 'go test ./...';
  }

  return 'npm test';
}

/** Extract concise error clues from failed test output. */
export function extractFailureSummary(rawOutput: string, maxChars = 3500): string {
  if (!rawOutput) return 'Unknown failure';
  const lines = rawOutput.split(/\r?\n/);
  const failureLines: string[] = [];

  const errorRegex = /(error|fail|assertion|cannot find|exception|undefined|unhandled|not ok|syntaxerror|typeerror|referenceerror)/i;

  let inFailureBlock = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (errorRegex.test(line)) {
      inFailureBlock = true;
      failureLines.push(line);
      // capture 3 lines of context around error
      for (let j = Math.max(0, i - 2); j <= Math.min(lines.length - 1, i + 3); j++) {
        if (!failureLines.includes(lines[j])) failureLines.push(lines[j]);
      }
    } else if (inFailureBlock && (line.trim().startsWith('at ') || line.trim().startsWith('-->') || line.includes('│') || line.includes('^'))) {
      failureLines.push(line);
    } else {
      inFailureBlock = false;
    }
  }

  const combined = failureLines.length > 0 ? failureLines.join('\n') : lines.slice(-40).join('\n');
  return combined.length > maxChars ? combined.slice(0, maxChars) + '\n... [truncated]' : combined;
}

/** A test run may take this long (real suites often need several minutes). */
const VERIFY_LIMIT = 15 * 60_000;
const MAX_OUTPUT = 4 * 1024 * 1024;

/** End a command and everything it started: a test runner's workers outlive the shell otherwise. */
function killTree(child: ChildProcess) {
  if (!child.pid || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    execFile(systemProgram('taskkill'), ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 5000 }, (error) => { if (error) child.kill(); });
  } else {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
  }
}

export class SelfHealingManager {
  /**
   * Run the test/build command once and return structured results.
   */
  async runVerification(cwd: string, customCommand?: string, options: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<VerificationResult> {
    const command = (customCommand || await detectVerificationCommand(cwd)).trim();
    const isWindows = process.platform === 'win32';
    const shell = isWindows ? systemProgram('cmd') : '/bin/sh';
    // cmd.exe gets the line exactly as typed (its own quoting rules), hence verbatim arguments.
    const shellArgs = isWindows ? ['/d', '/s', '/c', `"${command}"`] : ['-c', command];
    const startTime = Date.now(), timeoutMs = options.timeoutMs ?? VERIFY_LIMIT;

    return new Promise((resolve) => {
      let output = '', stopped: VerificationResult['stopped'], done = false;
      const finish = (exitCode: number, problem = '') => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        options.signal?.removeEventListener('abort', cancel);
        const text = `${output}${problem ? `\n${problem}` : ''}`.trim();
        const passed = exitCode === 0 && !stopped;
        resolve({ passed, exitCode, command, output: text, failureSummary: passed || stopped ? '' : extractFailureSummary(text), durationMs: Date.now() - startTime, ...(stopped ? { stopped } : {}) });
      };
      const child = spawn(shell, shellArgs, {
        cwd,
        env: { ...process.env, ...cliEnv(), CI: '1', FORCE_COLOR: '0' },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        windowsVerbatimArguments: isWindows,
        detached: !isWindows,
      });
      const stop = (reason: NonNullable<VerificationResult['stopped']>) => { stopped ??= reason; killTree(child); };
      const cancel = () => stop('cancelled');
      const timer = setTimeout(() => stop('timeout'), timeoutMs);
      // Only the end is kept of a very long output: that is where the failures are.
      const collect = (chunk: Buffer) => { output += chunk.toString('utf8'); if (output.length > MAX_OUTPUT) output = output.slice(-MAX_OUTPUT / 2); };
      child.stdout.on('data', collect);
      child.stderr.on('data', collect);
      child.on('error', (error) => finish(1, error.message));
      onEnded(child, (code) => finish(code ?? 1), 1500);
      options.signal?.addEventListener('abort', cancel);
      if (options.signal?.aborted) cancel();
    });
  }

  /**
   * Run self-healing cycle: test -> feed error to agent -> wait for agent -> re-test.
   */
  async runHealingLoop(options: {
    cwd: string;
    command?: string;
    maxAttempts?: number;
    signal?: AbortSignal;
    agentSend: (prompt: string) => Promise<void>;
    onProgress?: (attempt: number, max: number, stage: string, detail?: string) => void;
  }): Promise<SelfHealResult> {
    const maxAttempts = Math.min(Math.max(1, options.maxAttempts || 3), 5);
    const command = options.command || await detectVerificationCommand(options.cwd);
    const attempts: SelfHealAttempt[] = [];

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      options.onProgress?.(attempt, maxAttempts, 'testing', tr`กำลังรันคำสั่งตรวจสอบ: ${command}`);
      const verification = await this.runVerification(options.cwd, command, { signal: options.signal });

      // A run that did not finish says nothing about the code: never let the AI "fix" it.
      if (verification.stopped) {
        attempts.push({ attempt, verification });
        return {
          success: false,
          command,
          totalAttempts: attempt,
          attempts,
          error: verification.stopped === 'timeout'
            ? tr`คำสั่ง ${command} ทำงานเกิน ${VERIFY_LIMIT / 60_000} นาทีจึงถูกหยุด ยังไม่รู้ว่าผ่านหรือไม่ผ่าน ลองใช้คำสั่งทดสอบที่สั้นกว่านี้`
            : tr("หยุดตามที่คุณสั่งแล้ว"),
        };
      }

      if (verification.passed) {
        attempts.push({ attempt, verification });
        options.onProgress?.(attempt, maxAttempts, 'success', tr("การทดสอบทั้งหมดผ่านสมบูรณ์ 100%"));
        return {
          success: true,
          command,
          totalAttempts: attempt,
          attempts,
        };
      }

      // Verification failed
      const fixPrompt = `[Self-Healing Loop: attempt ${attempt}/${maxAttempts}]\n` +
        `The check command (${command}) failed (exit code ${verification.exitCode})\n` +
        `Failure summary:\n\`\`\`\n${verification.failureSummary}\n\`\`\`\n\n` +
        `Find the root cause of the error above, fix the related code files, and make sure the tests will pass. Do not delete or weaken tests to make them pass. ${replyLanguageRule()}`;

      attempts.push({
        attempt,
        verification,
        fixPrompt,
        fixedAt: Date.now(),
      });

      if (attempt < maxAttempts) {
        options.onProgress?.(attempt, maxAttempts, 'fixing', tr`พบข้อผิดพลาด - กำลังส่งผลให้ AI แก้ไขไฟล์ (รอบ ${attempt}/${maxAttempts})`);
        try {
          await options.agentSend(fixPrompt);
          if (options.signal?.aborted) return { success: false, command, totalAttempts: attempt, attempts, error: tr("หยุดตามที่คุณสั่งแล้ว") };
        } catch (error: any) {
          return {
            success: false,
            command,
            totalAttempts: attempt,
            attempts,
            error: tr`ส่งคำสั่งให้ Agent แก้ไขไม่สำเร็จ: ${error.message}`,
          };
        }
      }
    }

    options.onProgress?.(maxAttempts, maxAttempts, 'failed', tr`ครบ ${maxAttempts} รอบแล้ว แต่การทดสอบยังไม่ผ่าน`);
    return {
      success: false,
      command,
      totalAttempts: maxAttempts,
      attempts,
      error: tr`ไม่สามารถแก้โค้ดให้ผ่านการทดสอบได้หลังพยายาม ${maxAttempts} ครั้ง`,
    };
  }
}
