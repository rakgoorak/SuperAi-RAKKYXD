import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { BaseTool, ExecutionContext, ToolResult } from './BaseTool.js';
import { programPath } from './programs.js';

const run = promisify(execFile);

export interface GitArgs {
  action: 'status' | 'diff' | 'commit' | 'branch' | 'create_worktree' | 'remove_worktree';
  message?: string;
  path?: string;
  branchName?: string;
}

export class GitTool extends BaseTool {
  name = 'git';
  description = 'Perform git operations including status, diff, commit, and isolated worktrees for subagents.';
  parameters = {
    type: 'object' as const,
    properties: {
      action: {
        type: 'string',
        enum: ['status', 'diff', 'commit', 'branch', 'create_worktree', 'remove_worktree'],
        description: 'Git operation to perform.',
      },
      message: { type: 'string', description: 'Commit message for "commit" action.' },
      path: { type: 'string', description: 'Worktree path for "create_worktree" or "remove_worktree".' },
      branchName: { type: 'string', description: 'Branch name for worktree or branch creation.' },
    },
    required: ['action'],
  };

  async execute(args: GitArgs, context: ExecutionContext): Promise<ToolResult> {
    const cwd = context.cwd || process.cwd();
    // No shell in between: a message or a name reaches git exactly as written.
    const git = async (...parameters: string[]) =>
      (await run(programPath('git'), ['--no-pager', ...parameters], { cwd, windowsHide: true, maxBuffer: 16 * 1024 * 1024, timeout: 120_000, signal: context.signal })).stdout.trim();
    const failed = (error: string): ToolResult => ({ success: false, output: '', error });

    try {
      switch (args.action) {
        case 'status':
          return { success: true, output: await git('status', '--short') || 'Working tree clean (no changes).' };
        case 'diff':
          return { success: true, output: await git('diff', '--no-ext-diff', '--no-textconv') || 'No unstaged diffs.' };
        case 'commit':
          if (!args.message) return failed('Commit message required.');
          await git('add', '-A');
          return { success: true, output: await git('commit', '-m', args.message) };
        case 'branch':
          return { success: true, output: `Current branch: ${await git('branch', '--show-current')}` };
        case 'create_worktree':
          if (!args.path || !args.branchName) return failed('path and branchName required for create_worktree.');
          if (args.branchName.startsWith('-')) return failed(`Invalid branch name: ${args.branchName}`);
          return { success: true, output: await git('worktree', 'add', '-b', args.branchName, '--', args.path) || `Worktree created at ${args.path}` };
        case 'remove_worktree':
          if (!args.path) return failed('path required for remove_worktree.');
          // Without --force git keeps a worktree that still has uncommitted work.
          return { success: true, output: await git('worktree', 'remove', '--', args.path) || `Worktree removed from ${args.path}` };
        default:
          return failed(`Unsupported git action: ${(args as any).action}`);
      }
    } catch (err: any) {
      return failed(`Git error: ${String(err.stderr || err.message).trim()}`);
    }
  }
}
