import { spawn, execFile } from 'node:child_process';
import { BaseTool, ExecutionContext, ToolResult } from './BaseTool.js';
import { programPath } from './programs.js';

export interface BashArgs {
  command: string;
  timeoutMs?: number;
}

export function truncateOutput(text: string, maxChars = 12000, maxLines = 300): string {
  if (!text) return text;
  const lines = text.split('\n');
  if (lines.length > maxLines) {
    const keepHead = Math.floor(maxLines / 2);
    const keepTail = maxLines - keepHead;
    const omitted = lines.length - maxLines;
    return [
      ...lines.slice(0, keepHead),
      `\n[... Omitted ${omitted} lines to preserve token context ...]\n`,
      ...lines.slice(-keepTail),
    ].join('\n');
  }
  if (text.length > maxChars) {
    const half = Math.floor(maxChars / 2);
    return `${text.slice(0, half)}\n\n[... Truncated ${text.length - maxChars} chars to preserve token context ...]\n\n${text.slice(-half)}`;
  }
  return text;
}

export class BashTool extends BaseTool {
  name = 'bash';
  description = 'Execute a shell/terminal command in the workspace. Supports streaming output and timeout.';
  parameters = {
    type: 'object' as const,
    properties: {
      command: {
        type: 'string',
        description: 'The shell command to execute.',
      },
      timeoutMs: {
        type: 'number',
        description: 'Command timeout in milliseconds (default 120,000ms).',
      },
    },
    required: ['command'],
  };

  async execute(args: BashArgs, context: ExecutionContext = { cwd: process.cwd() }): Promise<ToolResult> {
    if (context.signal?.aborted) return { success: false, output: '', error: 'ยกเลิกคำสั่งแล้ว' };
    const { command, timeoutMs = 120_000 } = args;
    const cwd = context?.cwd || process.cwd();
    const isWindows = process.platform === 'win32';

    return new Promise((resolve) => {
      let stdout = '';
      let stderr = '';
      let timedOut = false;

      const shell = isWindows ? programPath('powershell') : 'bash';
      // Windows PowerShell answers in the computer's old code page, which breaks Thai and other text.
      const shellArgs = isWindows ? ['-NoProfile', '-Command', `[Console]::OutputEncoding=[Text.Encoding]::UTF8; ${command}`] : ['-c', command];

      const child = spawn(shell, shellArgs, {
        cwd,
        env: { ...process.env, ...context.env },
        windowsHide: true,
      });
      const stop = () => {
        if(isWindows && child.pid)execFile(programPath('taskkill'),['/PID',String(child.pid),'/T','/F'],{windowsHide:true},()=>{});
        else child.kill();
      };
      const onAbort = () => stop();
      context.signal?.addEventListener('abort', onAbort, { once: true });

      const timer = setTimeout(() => {
        timedOut = true;
        stop();
      }, timeoutMs);

      // Decoded as a stream, so a letter split between two chunks stays whole.
      child.stdout?.setEncoding('utf-8').on('data', (text: string) => {
        stdout += text;
        if (context.onStream) {
          context.onStream(text);
        }
      });

      child.stderr?.setEncoding('utf-8').on('data', (text: string) => {
        stderr += text;
        if (context.onStream) {
          context.onStream(text);
        }
      });

      child.on('error', (err) => {
        context.signal?.removeEventListener('abort', onAbort);
        clearTimeout(timer);
        resolve({
          success: false,
          output: stdout,
          error: `Process execution error: ${err.message}`,
        });
      });

      child.on('close', (code) => {
        context.signal?.removeEventListener('abort', onAbort);
        clearTimeout(timer);
        if (timedOut) {
          resolve({
            success: false,
            output: stdout,
            error: `Command timed out after ${timeoutMs}ms. Output before timeout:\n${stdout}`,
          });
          return;
        }

        const combined = truncateOutput(stdout + (stderr ? `\n[stderr]\n${stderr}` : ''));
        resolve({
          success: code === 0,
          output: combined || `Command finished with exit code ${code}`,
          metadata: { exitCode: code },
          error: code !== 0 ? `Command exited with non-zero code ${code}` : undefined,
        });
      });
    });
  }
}
