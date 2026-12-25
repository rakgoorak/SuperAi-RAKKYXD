import fs from 'node:fs/promises';
import path from 'node:path';
import { BaseTool, ExecutionContext, ToolResult } from './BaseTool.js';

const isInside = (root: string, target: string) => {
  const relative = path.relative(root, target);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};

/**
 * Where a file named by the AI really is. The file tools work in the project folder only: a page or
 * file the AI read could otherwise talk it into opening keys or changing settings elsewhere. Links are
 * followed first, so one inside the project cannot lead out of it.
 */
async function insideProject(cwd: string, filePath: string): Promise<string> {
  if (typeof filePath !== 'string' || !filePath.trim() || /[\u0000-\u001f]/.test(filePath)) throw new Error('A file path is required.');
  const root = await fs.realpath(cwd), target = path.resolve(cwd, filePath);
  // A network path is refused before it is touched: only looking at it signs in to that computer.
  if (!isInside(path.resolve(cwd), target) && !isInside(root, target)) throw new Error('This path is outside the project folder.');
  let existing = target, rest = '';
  for (;;) {
    const real = await fs.realpath(existing).catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
    if (real) {
      if (!isInside(root, real)) throw new Error('This path leads outside the project folder.');
      return path.join(real, rest);
    }
    rest = path.join(path.basename(existing), rest);
    existing = path.dirname(existing);
  }
}

/** "src/**\/*.ts" as a pattern for paths with forward slashes. A pattern without a slash matches the name anywhere. */
function globPattern(glob: string): RegExp {
  const text = glob.replace(/\\/g, '/').replace(/^\.?\//, '');
  let source = '', depth = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '*' && text[i + 1] === '*') { i++; if (text[i + 1] === '/') { i++; source += '(?:.*/)?'; } else source += '.*'; }
    else if (char === '*') source += '[^/]*';
    else if (char === '?') source += '[^/]';
    else if (char === '{') { depth++; source += '(?:'; }
    else if (char === '}' && depth) { depth--; source += ')'; }
    else if (char === ',' && depth) source += '|';
    else source += char.replace(/[.+^$()|[\]\\{}]/g, '\\$&');
  }
  return new RegExp(`${text.includes('/') ? '^' : '(?:^|/)'}${source}${')'.repeat(depth)}$`, 'i');
}

const MAX_FOUND = 1000;
/** Bigger files are generated or data, not source to search. */
const MAX_GREP_SIZE = 2 * 1024 * 1024;

export class ViewFileTool extends BaseTool {
  name = 'view_file';
  description = 'Read the contents of a file with optional line range slicing (1-indexed).';
  parameters = {
    type: 'object' as const,
    properties: {
      filePath: { type: 'string', description: 'Absolute or relative path to the file.' },
      startLine: { type: 'number', description: 'Optional 1-indexed start line.' },
      endLine: { type: 'number', description: 'Optional 1-indexed end line.' },
    },
    required: ['filePath'],
  };

  async execute(
    args: { filePath: string; startLine?: number; endLine?: number },
    context: ExecutionContext
  ): Promise<ToolResult> {
    try {
      const fullPath = await insideProject(context.cwd, args.filePath);
      const raw = await fs.readFile(fullPath, 'utf-8');
      const lines = raw.split('\n');
      const MAX_VIEW_LINES = 500;
      const start = Math.max(1, args.startLine ?? 1);
      const requestedEnd = args.endLine ?? lines.length;
      const end = Math.min(lines.length, requestedEnd, start + MAX_VIEW_LINES - 1);
      const truncated = requestedEnd > end || (start + MAX_VIEW_LINES - 1 < lines.length && args.endLine === undefined);

      let sliced = lines
        .slice(start - 1, end)
        .map((line, idx) => `${start + idx}: ${line}`)
        .join('\n');

      if (truncated) {
        sliced += `\n[... Showing lines ${start}-${end} of ${lines.length}. Specify startLine=${end + 1} to inspect more lines ...]`;
      }

      return {
        success: true,
        output: sliced,
        metadata: { totalLines: lines.length, startLine: start, endLine: end, truncated },
      };
    } catch (err: any) {
      return {
        success: false,
        output: '',
        error: `Failed to read file "${args.filePath}": ${err.message}`,
      };
    }
  }
}

export class WriteFileTool extends BaseTool {
  name = 'write_file';
  description = 'Create or overwrite a file with the given content. Creates parent directories automatically.';
  parameters = {
    type: 'object' as const,
    properties: {
      filePath: { type: 'string', description: 'Path to target file.' },
      content: { type: 'string', description: 'Content to write.' },
    },
    required: ['filePath', 'content'],
  };

  async execute(
    args: { filePath: string; content: string },
    context: ExecutionContext
  ): Promise<ToolResult> {
    try {
      const fullPath = await insideProject(context.cwd, args.filePath);
      await fs.mkdir(path.dirname(fullPath), { recursive: true });
      await fs.writeFile(fullPath, args.content, 'utf-8');
      return {
        success: true,
        output: `Successfully wrote ${Buffer.byteLength(args.content, 'utf-8')} bytes to ${args.filePath}`,
      };
    } catch (err: any) {
      return {
        success: false,
        output: '',
        error: `Failed to write file "${args.filePath}": ${err.message}`,
      };
    }
  }
}

export class ReplaceFileContentTool extends BaseTool {
  name = 'replace_file_content';
  description = 'Replace an exact contiguous block of text in an existing file.';
  parameters = {
    type: 'object' as const,
    properties: {
      filePath: { type: 'string', description: 'Path to target file.' },
      targetContent: { type: 'string', description: 'Exact string to be replaced.' },
      replacementContent: { type: 'string', description: 'New string to insert.' },
      allowMultiple: { type: 'boolean', description: 'Allow replacing multiple occurrences.' },
    },
    required: ['filePath', 'targetContent', 'replacementContent'],
  };

  async execute(
    args: { filePath: string; targetContent: string; replacementContent: string; allowMultiple?: boolean },
    context: ExecutionContext
  ): Promise<ToolResult> {
    try {
      const fullPath = await insideProject(context.cwd, args.filePath);
      const content = await fs.readFile(fullPath, 'utf-8');
      const occurrences = content.split(args.targetContent).length - 1;

      if (!args.targetContent || occurrences === 0) {
        return {
          success: false,
          output: '',
          error: `Target content not found in "${args.filePath}". Ensure exact whitespace and linebreaks match.`,
        };
      }

      if (occurrences > 1 && !args.allowMultiple) {
        return {
          success: false,
          output: '',
          error: `Target content occurs ${occurrences} times in "${args.filePath}". Specify a larger unique block or set allowMultiple=true.`,
        };
      }

      const updated = args.allowMultiple
        ? content.split(args.targetContent).join(args.replacementContent)
        : content.replace(args.targetContent, () => args.replacementContent); // as text: "$&" has no meaning here

      await fs.writeFile(fullPath, updated, 'utf-8');
      return {
        success: true,
        output: `Successfully replaced ${occurrences} occurrence(s) in ${args.filePath}.`,
      };
    } catch (err: any) {
      return {
        success: false,
        output: '',
        error: `Failed to edit "${args.filePath}": ${err.message}`,
      };
    }
  }
}

export class GlobSearchTool extends BaseTool {
  name = 'glob_search';
  description = 'Find files matching a glob pattern relative to the current workspace.';
  parameters = {
    type: 'object' as const,
    properties: {
      pattern: { type: 'string', description: 'Glob pattern (e.g. "**/*.ts", "src/**/*.json").' },
    },
    required: ['pattern'],
  };

  async execute(args: { pattern: string }, context: ExecutionContext): Promise<ToolResult> {
    const baseDir = context.cwd;
    const matches: string[] = [];
    const wanted = globPattern(String(args.pattern || '*'));

    async function walk(dir: string, rel: string) {
      if (context.signal?.aborted) return;
      let entries;
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }

      for (const entry of entries) {
        if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist') continue;
        const entryRel = rel ? `${rel}/${entry.name}` : entry.name;
        const entryFull = path.join(dir, entry.name);

        if (entry.isDirectory()) {
          await walk(entryFull, entryRel);
        } else if (entry.isFile()) {
          if (wanted.test(entryRel)) matches.push(entryRel);
        }
      }
    }

    await walk(baseDir, '');
    return {
      success: true,
      output: matches.length > 0
        ? matches.slice(0, MAX_FOUND).join('\n') + (matches.length > MAX_FOUND ? `\n[... ${matches.length - MAX_FOUND} more, use a narrower pattern ...]` : '')
        : 'No matching files found.',
      metadata: { count: matches.length, files: matches },
    };
  }
}

export class GrepSearchTool extends BaseTool {
  name = 'grep_search';
  description = 'Search for text or regex across files in the workspace.';
  parameters = {
    type: 'object' as const,
    properties: {
      query: { type: 'string', description: 'Text or regex pattern to search for.' },
      extension: { type: 'string', description: 'Optional file extension filter (e.g. ".ts", ".js").' },
    },
    required: ['query'],
  };

  async execute(
    args: { query: string; extension?: string },
    context: ExecutionContext
  ): Promise<ToolResult> {
    const baseDir = context.cwd;
    const results: string[] = [];
    let regex: RegExp;
    // Text such as "foo(" is no regex: search for it as it is.
    try { regex = new RegExp(args.query, 'i'); }
    catch { regex = new RegExp(String(args.query).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); }

    async function walk(dir: string, rel: string) {
      if (context.signal?.aborted) return;
      let entries;
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }

      for (const entry of entries) {
        if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist') continue;
        const entryRel = rel ? `${rel}/${entry.name}` : entry.name;
        const entryFull = path.join(dir, entry.name);

        if (entry.isDirectory()) {
          await walk(entryFull, entryRel);
        } else if (entry.isFile()) {
          if (args.extension && !entry.name.endsWith(args.extension)) continue;
          try {
            if ((await fs.stat(entryFull)).size > MAX_GREP_SIZE) continue;
            const content = await fs.readFile(entryFull, 'utf-8');
            if (content.includes('\0')) continue;
            const lines = content.split('\n');
            lines.forEach((line, idx) => {
              if (regex.test(line)) {
                results.push(`${entryRel}:${idx + 1}: ${line.trim().slice(0, 500)}`);
              }
            });
          } catch {}
        }
      }
    }

    await walk(baseDir, '');
    return {
      success: true,
      output: results.length > 0 ? results.slice(0, 100).join('\n') : `No matches found for "${args.query}".`,
      metadata: { totalMatches: results.length },
    };
  }
}
