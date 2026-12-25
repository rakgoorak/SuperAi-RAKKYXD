import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import fs from 'node:fs';
import path from 'node:path';
import { chatParser, chatArguments, claudeLiveArguments, shellCommand, toolKind, toolTitle, parseGoDurationMs, CliChatManager, type ChatMessage } from '../server/CliChat.js';
import { BROWSER_MCP, antigravityBrowserArgs, cleanupAntigravityBrowserConfig, setBrowserBase, withOpenCodeBrowser } from '../server/BrowserTools.js';

const lines = (agent: string, events: unknown[]) => {
  const parse = chatParser(agent, 't1');
  return events.map((e) => parse(JSON.stringify(e)));
};

test('failed OpenCode task writes do not replace the accepted checklist; empty writes clear it', () => {
  const updates = lines('opencode', [
    { type: 'tool_use', part: { tool: 'todowrite', state: { status: 'error', input: { todos: [{ content: 'unverified', status: 'completed' }] }, error: 'denied' } } },
    { type: 'tool_use', part: { tool: 'todowrite', state: { status: 'completed', input: { todos: [] } } } },
  ]);
  assert.equal(updates[0].items?.some(item => item.kind === 'todos') ?? false, false);
  assert.deepEqual(updates[1].items, [{ id: 't1-todos', kind: 'todos', todos: [] }]);
});

test('resumed turns remind the agent to reconcile task status without claiming tool activity proves completion', async () => {
  const fake = fakeSpawner(), chats = new CliChatManager(fake.spawner as any, undefined, launch);
  chats.setConversation('tasks-sync', 'existing');
  chats.send('tasks-sync', { agent: 'opencode', cwd: process.cwd(), text: 'continue' });
  const prompt = fake.calls[0].args.at(-1)!;
  assert.match(prompt, /\[Task progress\]/);
  assert.match(prompt, /Do not infer completion from tool-call counts/);
  fake.finish(fake.calls[0].proc, [{ type: 'text', part: { text: 'done' } }]);
  await settle(chats, 'tasks-sync');
});

test('accepted task updates refresh their timestamp in place and tool activity never completes tasks', async () => {
  const fake = fakeSpawner(), chats = new CliChatManager(fake.spawner as any, undefined, launch);
  chats.send('task-time', { agent: 'opencode', cwd: process.cwd(), text: 'work' });
  const proc = fake.calls[0].proc;
  const update = (status: string) => ({ type: 'tool_use', part: { tool: 'todowrite', state: { status: 'completed', input: { todos: [{ content: 'verify', status }] } } } });
  proc.stdout.write(JSON.stringify(update('pending')) + '\n');
  const first = chats.snapshot('task-time').items.find(item => item.kind === 'todos')!;
  await new Promise(resolve => setTimeout(resolve, 10));
  proc.stdout.write(JSON.stringify(update('in_progress')) + '\n');
  proc.stdout.write(JSON.stringify({ type: 'tool_use', part: { id: 'edit', tool: 'edit', state: { status: 'completed', input: { filePath: 'app.js' } } } }) + '\n');
  const tasks = chats.snapshot('task-time').items.filter(item => item.kind === 'todos');
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].id, first.id);
  assert.ok(tasks[0].at > first.at);
  assert.equal((tasks[0] as any).todos[0].status, 'in_progress');
  fake.finish(proc, [{ type: 'text', part: { text: 'needs verification' } }]);
  await settle(chats, 'task-time');
});

test('OpenCode automatic permission rejection does not claim the user pressed deny', () => {
  const result = lines('opencode', [{ type: 'tool_use', sessionID: 's', part: { id: 'p', tool: 'bash', state: { status: 'error', input: { command: 'echo test' }, error: 'The user rejected permission to use this specific tool call.' } } }])[0];
  const item = result.items![0] as any;
  assert.equal(item.status, 'failed');
  assert.match(item.output, /OpenCode ปฏิเสธ.*ไม่มีปุ่ม.*Terminal/);
});

test('Codex events become messages and command cards without the PowerShell wrapper', () => {
  const ps = '"C:\\\\WINDOWS\\\\System32\\\\WindowsPowerShell\\\\v1.0\\\\powershell.exe" -Command \'echo hi\'';
  const [thread, , started, done, failed, message, end] = lines('codex', [
    { type: 'thread.started', thread_id: 'abc' },
    { type: 'turn.started' },
    { type: 'item.started', item: { id: 'item_1', type: 'command_execution', command: ps, aggregated_output: '', exit_code: null, status: 'in_progress' } },
    { type: 'item.completed', item: { id: 'item_1', type: 'command_execution', command: ps, aggregated_output: 'hi\r\n', exit_code: 0, status: 'completed' } },
    { type: 'item.completed', item: { id: 'item_2', type: 'command_execution', command: 'bash -lc "false"', aggregated_output: '', exit_code: 1, status: 'completed' } },
    { type: 'item.completed', item: { id: 'item_3', type: 'agent_message', text: 'คำตอบ **ภาษาไทย**' } },
    { type: 'turn.completed', usage: {} },
  ]);
  assert.equal(thread.conversationId, 'abc');
  assert.deepEqual(started.items, [{ id: 't1-item_1', kind: 'tool', tool: 'command', title: 'echo hi', output: undefined, status: 'running' }]);
  assert.equal((done.items![0] as any).status, 'done');
  assert.equal((done.items![0] as any).output, 'hi\r\n');
  assert.equal((failed.items![0] as any).status, 'failed', 'a non-zero exit code is a failure');
  assert.equal((failed.items![0] as any).title, 'false');
  assert.deepEqual(message.items, [{ id: 't1-item_3', kind: 'assistant', text: 'คำตอบ **ภาษาไทย**' }]);
  assert.equal(end.done, true);
  assert.deepEqual(lines('codex', [{ type: 'item.completed', item: { id: 'r', type: 'reasoning', text: 'x' } }])[0], {}, 'reasoning is not shown');
  assert.deepEqual(lines('codex', ['not json'])[0], {});
  assert.match(lines('codex', [{ type: 'turn.failed', error: { message: 'quota' } }])[0].error!, /quota/);
});

test('provider usage is reported only when the CLI supplies actual token counts', () => {
  const codex = lines('codex', [{ type: 'turn.completed', usage: { input_tokens: 1200, cached_input_tokens: 800, output_tokens: 42 } }])[0];
  assert.match((codex.items![0] as any).text, /input 1,200.*cached input \(รวมใน input\) 800.*output 42/);
  const claude = lines('claude-code', [{ type: 'result', subtype: 'success', usage: { input_tokens: 100, cache_read_input_tokens: 50, cache_creation_input_tokens: 20, output_tokens: 10 } }])[0];
  assert.match((claude.items![0] as any).text, /input \(ไม่รวม cache\) 100.*cache read 50.*cache write 20.*output 10/);
  assert.equal(lines('codex', [{ type: 'turn.completed' }])[0].items, undefined);
});

test('Antigravity text deltas join into one message; tools show their main parameter', () => {
  const steps = lines('antigravity', [
    { event: 'init', conversation_id: 'conv-1' },
    { event: 'step_update', step_update: { step_index: 0, state: 'DONE', step_type: 'user_input' } },
    { event: 'step_update', step_update: { step_index: 1, state: 'DONE', step_type: 'agent_response' } },
    { event: 'step_update', step_update: { step_index: 2, state: 'ACTIVE', step_type: 'tool', tool_name: 'run_command', tool_info: { name: 'run_command', parameters: { CommandLine: 'npm test', Cwd: 'D:\\x' } } } },
    { event: 'step_update', step_update: { step_index: 2, state: 'DONE', step_type: 'tool', tool_name: 'run_command', tool_info: { name: 'run_command', parameters: { CommandLine: 'npm test' }, output: 'ok' } } },
    { event: 'step_update', step_update: { step_index: 3, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'สวัส' } },
    { event: 'step_update', step_update: { step_index: 3, state: 'DONE', step_type: 'agent_response', text_delta: 'ดี' } },
    { event: 'result', result: { status: 'SUCCESS', response: 'สวัสดี\n' } },
  ]);
  assert.equal(steps[0].conversationId, 'conv-1');
  assert.deepEqual(steps[1], {});
  assert.deepEqual(steps[2], {}, 'an empty response step (thinking) shows nothing');
  assert.deepEqual(steps[3].items, [{ id: 't1-s2', kind: 'tool', tool: 'command', title: 'npm test', output: undefined, status: 'running' }]);
  assert.equal((steps[4].items![0] as any).output, 'ok');
  assert.deepEqual(steps[6].items, [{ id: 't1-s3', kind: 'assistant', text: 'สวัสดี' }]);
  assert.deepEqual(steps[7], { done: true, items: undefined }, 'the final response is not repeated');
  const silent = lines('antigravity', [{ event: 'result', result: { status: 'SUCCESS', response: 'done' } }])[0];
  assert.equal((silent.items![0] as any).text, 'done', 'an answer seen only in the result is still shown');
  assert.match(lines('antigravity', [{ event: 'result', result: { status: 'ERROR', error: { message: 'quota exceeded' } } }])[0].error!, /quota/);
  assert.match(lines('antigravity', [{ event: 'result', result: { status: 'SUCCESS', response: '', denied_actions: [{ action: 'read_file', display_name: 'ReadFile' }] } }])[0].error!, /ReadFile/, 'an empty answer after a refused tool is explained');
});

test('turn arguments resume the conversation and keep edits in the project', () => {
  const first = chatArguments('codex', { prompt: 'x', model: 'gpt-6-luna', effort: 'low', files: ['C:/a.png'] });
  assert.deepEqual(first.slice(0, 3), ['exec', '--approve-for-me', '--json']);
  assert.ok(first.includes('sandbox_mode="workspace-write"'));
  assert.ok(first.includes('--image=C:/a.png'));
  assert.equal(first.at(-1), '-', 'Codex reads the prompt from stdin');
  assert.deepEqual(chatArguments('codex', { prompt: 'x', conversationId: 'abc' }).slice(0, 4), ['exec', '--approve-for-me', 'resume', 'abc']);
  const agy = chatArguments('antigravity', { prompt: 'คำถาม "quoted"', conversationId: 'conv-1' });
  assert.equal(agy[agy.indexOf('--conversation') + 1], 'conv-1');
  assert.equal(agy[agy.indexOf('--output-format') + 1], 'stream-json');
  assert.equal(agy.at(-1), '--print=คำถาม "quoted"');
  assert.throws(() => chatArguments('freebuff', { prompt: 'x' }), /terminal/);
  assert.equal(shellCommand('/bin/bash -lc \'ls -la\''), 'ls -la');
  assert.equal(shellCommand('git status'), 'git status');
});

// Tests must not depend on the CLIs being installed (CI has none).
const launch = (id: string, args: string[]) => ({ command: id, args });

function fakeSpawner() {
  const calls: { command: string; args: string[]; stdin: string; proc: any }[] = [];
  const spawner = (command: string, args: string[]) => {
    const proc: any = new EventEmitter();
    proc.stdout = new PassThrough();
    proc.stderr = new PassThrough();
    proc.stdin = new PassThrough();
    proc.kill = () => true;
    const call = { command, args, stdin: '', proc };
    proc.stdin.on('data', (d: Buffer) => (call.stdin += d.toString()));
    calls.push(call);
    return proc;
  };
  // Like a real child process: 'close' only after stdout and stderr have been read to the end.
  const finish = (proc: any, events: unknown[], code = 0, stderr = '') => {
    const ended = (stream: PassThrough) => new Promise((r) => stream.once('end', r));
    Promise.all([ended(proc.stdout), ended(proc.stderr)]).then(() => proc.emit('close', code));
    proc.stdout.end(events.map((e) => JSON.stringify(e)).join('\n'));
    proc.stderr.end(stderr);
  };
  return { calls, spawner, finish };
}
// Waits for the chat's turn to finish (or a short pause when nothing is running), however busy the machine.
const settle = async (chats?: CliChatManager, id?: string) => {
  const until = Date.now() + 5000;
  do await new Promise((r) => setTimeout(r, 10));
  while (chats && id && chats.isRunning(id) && Date.now() < until);
};

test('a CLI slash command is sent alone, with no style, context or attachment list before or after it', async () => {
  const fake = fakeSpawner();
  const chats = new CliChatManager(fake.spawner as any, undefined, launch);
  const context = { text: 'RULES', instructions: true, files: [], preparedAt: Date.now() };
  chats.send('g1', { agent: 'antigravity', cwd: process.cwd(), text: '/goal all tests pass', responseStyle: 'concise', projectContext: context as any, attachments: ['C:/x/spec.pdf'] });
  assert.equal(fake.calls[0].args.at(-1), '--print=/goal all tests pass');
  fake.finish(fake.calls[0].proc, [{ event: 'result', result: { conversation_id: 'c-1', status: 'SUCCESS', response: 'ok' } }]);
  await settle(chats, 'g1');
  // The project context was held back, so the next ordinary message still carries it.
  chats.send('g1', { agent: 'antigravity', cwd: process.cwd(), text: 'ต่อเลย', projectContext: context as any });
  assert.match(fake.calls[1].args.at(-1)!, /RULES[\s\S]*ต่อเลย/);
});

test('the manager streams items, resumes the next turn and rejects overlapping turns', async () => {
  const fake = fakeSpawner();
  const chats = new CliChatManager(fake.spawner as any, undefined, launch);
  const seen: ChatMessage[] = [];
  chats.subscribe('s1', (m) => seen.push(m));
  assert.equal(seen[0].type, 'snapshot');

  chats.send('s1', { agent: 'codex', cwd: process.cwd(), text: ' สวัสดี ', attachments: ['C:/x/shot.png', 'C:/x/spec.pdf'] });
  assert.deepEqual(chats.running(), ['s1']);
  assert.throws(() => chats.send('s1', { agent: 'codex', cwd: process.cwd(), text: 'อีก' }), /ยังตอบ/);
  const turn = fake.calls[0];
  assert.ok(turn.args.includes('--image=C:/x/shot.png'));
  fake.finish(turn.proc, [
    { type: 'thread.started', thread_id: 'th-1' },
    { type: 'item.completed', item: { id: 'item_0', type: 'agent_message', text: 'ตอบแล้ว' } },
    { type: 'turn.completed' },
  ]);
  await settle(chats, 's1');
  assert.match(turn.stdin, /สวัสดี\n\nAttached files:\n- C:\/x\/spec\.pdf/, 'non-image files are listed in the prompt');
  const chat = chats.snapshot('s1');
  assert.equal(chat.running, false);
  assert.equal(chat.conversationId, 'th-1');
  assert.deepEqual(chat.items.map((i) => [i.kind, (i as any).text]), [['user', 'สวัสดี'], ['assistant', 'ตอบแล้ว']]);
  assert.deepEqual((chat.items[0] as any).attachments, ['shot.png', 'spec.pdf']);
  assert.ok(seen.some((m) => m.type === 'state' && !m.running));

  chats.send('s1', { agent: 'codex', cwd: process.cwd(), text: 'ต่อ' });
  const resumed = fake.calls[1].args;
  assert.ok(resumed.indexOf('resume') > resumed.indexOf('exec') && resumed.indexOf('resume') < resumed.indexOf('--json'), 'resume comes right after exec and its options');
  assert.equal(resumed[resumed.indexOf('resume') + 1], 'th-1');
  fake.finish(fake.calls[1].proc, [], 1, '{"message":"usage limit reached"}');
  await settle(chats, 's1');
  const last = chats.snapshot('s1').items.at(-1)!;
  assert.equal(last.kind, 'error');
  assert.match((last as any).text, /usage limit reached/);
});

test('two chat tabs cannot resume the same Codex conversation until the writer closes', async () => {
  const fake = fakeSpawner();
  const chats = new CliChatManager(fake.spawner as any, undefined, launch);
  chats.setConversation('a', 'shared-thread');
  chats.setConversation('b', 'shared-thread');
  const input = { agent: 'codex', cwd: process.cwd(), text: 'hello' };
  chats.send('a', input);
  assert.throws(() => chats.send('b', input), /อีกแท็บ/);
  assert.equal(fake.calls.length, 1);
  assert.equal(chats.snapshot('b').items.length, 0);
  assert.throws(() => chats.setConversation('a', 'another-thread'), /ยังตอบ/);
  fake.finish(fake.calls[0].proc, [], 0);
  await settle(chats, 'a');
  chats.send('b', input);
  assert.equal(fake.calls.length, 2);
  fake.finish(fake.calls[1].proc, [], 0);
  await settle(chats, 'b');
});

test('stopping a turn marks running tools and says it stopped', async () => {
  const fake = fakeSpawner();
  const chats = new CliChatManager(fake.spawner as any, undefined, launch);
  chats.send('s2', { agent: 'antigravity', cwd: process.cwd(), text: 'ทำงาน' });
  const proc = fake.calls[0].proc;
  proc.stdout.write(JSON.stringify({ event: 'step_update', step_update: { step_index: 1, state: 'ACTIVE', step_type: 'tool', tool_name: 'run_command', tool_info: { parameters: { CommandLine: 'sleep 99' } } } }) + '\n');
  const until = Date.now() + 5000;
  while (!chats.snapshot('s2').items.some((i) => i.kind === 'tool') && Date.now() < until) await settle();
  assert.equal(chats.cancel('s2'), true);
  proc.emit('close', 1);
  await settle(chats, 's2');
  const items = chats.snapshot('s2').items;
  assert.equal((items.find((i) => i.kind === 'tool') as any).status, 'failed');
  assert.deepEqual([items.at(-1)!.kind, (items.at(-1) as any).text], ['notice', 'หยุดแล้ว']);
  assert.equal(items.filter((i) => i.kind === 'error').length, 0, 'a stop is not reported as an error');
  assert.equal(chats.cancel('s2'), false);
  assert.throws(() => chats.send('s3', { agent: 'freebuff', cwd: process.cwd(), text: 'x' }), /terminal/);
});

test('Claude Code stream-json: text, tool calls with their results, and the session id', () => {
  const [init, call, result, sub, answer, end] = lines('claude-code', [
    { type: 'system', subtype: 'init', session_id: 'sess-1' },
    { type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'echo hi', description: 'Print hi' } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'hi', is_error: false }] } },
    { type: 'assistant', parent_tool_use_id: 'tu9', message: { id: 'm9', content: [{ type: 'text', text: 'sub-agent chatter' }] } },
    { type: 'assistant', message: { id: 'm2', content: [{ type: 'text', text: 'เสร็จแล้ว' }] } },
    { type: 'result', subtype: 'success', is_error: false, result: 'เสร็จแล้ว' },
  ]);
  assert.equal(init.conversationId, 'sess-1');
  assert.deepEqual(call.items, [{ id: 't1-tu1', kind: 'tool', tool: 'command', title: 'echo hi', status: 'running' }]);
  assert.deepEqual(result.items, [{ id: 't1-tu1', kind: 'tool', tool: 'command', title: 'echo hi', status: 'done', output: 'hi' }]);
  assert.deepEqual(sub, {}, 'sub-agent messages are left out');
  assert.deepEqual(answer.items, [{ id: 't1-m2-0', kind: 'assistant', text: 'เสร็จแล้ว' }]);
  assert.deepEqual(end, { done: true, items: undefined });
  assert.match(lines('claude-code', [{ type: 'result', subtype: 'error_max_turns', is_error: true }])[0].error!, /max_turns/);
  const read = lines('claude-code', [{ type: 'assistant', message: { id: 'm', content: [{ type: 'tool_use', id: 'r', name: 'Read', input: { file_path: 'C:/x/a.ts' } }] } }])[0];
  assert.deepEqual([(read.items![0] as any).tool, (read.items![0] as any).title], ['read', 'C:/x/a.ts']);
});

test('OpenCode run --format json: finished parts and errors', () => {
  const [tool, text, error] = lines('opencode', [
    { type: 'tool_use', sessionID: 'ses_1', part: { id: 'p1', tool: 'bash', state: { status: 'completed', input: { command: 'ls' }, output: 'a.txt', title: 'ls' } } },
    { type: 'text', sessionID: 'ses_1', part: { id: 'p2', text: 'มีไฟล์ a.txt' } },
    { type: 'error', sessionID: 'ses_1', error: { name: 'APIError', data: { message: 'Invalid credential' } } },
  ]);
  assert.equal(tool.conversationId, 'ses_1');
  assert.deepEqual(tool.items, [{ id: 't1-p1', kind: 'tool', tool: 'command', title: 'ls', output: 'a.txt', status: 'done' }]);
  assert.deepEqual(text.items, [{ id: 't1-p2', kind: 'assistant', text: 'มีไฟล์ a.txt' }]);
  assert.match(error.error!, /Invalid credential/);
  const args = chatArguments('opencode', { prompt: 'สวัสดี', conversationId: 'ses_1', files: ['C:/a.pdf'] });
  assert.deepEqual(args.slice(0, 5), ['run', '--format', 'json', '--session', 'ses_1']);
  assert.deepEqual(args.slice(-4), ['--file', 'C:/a.pdf', '--', 'สวัสดี']);
  const claude = chatArguments('claude-code', { prompt: 'x', conversationId: 'sess-1' });
  assert.equal(claude[claude.indexOf('--resume') + 1], 'sess-1');
  assert.equal(claude[claude.indexOf('--output-format') + 1], 'stream-json');
});

test('chat history is saved to disk and comes back; deleting removes it', async () => {
  const fsMod = await import('node:fs');
  const osMod = await import('node:os');
  const pathMod = await import('node:path');
  const dir = fsMod.mkdtempSync(pathMod.join(osMod.tmpdir(), 'superai-chats-'));
  const fake = fakeSpawner();
  const first = new CliChatManager(fake.spawner as any, dir, launch);
  const changes: string[] = [];
  first.onChange = (id) => changes.push(id);
  first.send('s1', { agent: 'claude-code', cwd: process.cwd(), text: 'จำคำว่า KIWI', model: 'original-model', effort: 'high' });
  fake.finish(fake.calls[0].proc, [
    { type: 'system', subtype: 'init', session_id: 'sess-9' },
    { type: 'assistant', message: { id: 'm', content: [{ type: 'text', text: 'จำแล้ว' }] } },
    { type: 'assistant', message: { id: 'm2', content: [{ type: 'tool_use', id: 'cut', name: 'Bash', input: { command: 'sleep 9' } }] } },
  ]);
  await settle(first, 's1');
  assert.match(fake.calls[0].stdin, /KIWI/, 'Claude Code reads the prompt from stdin');
  assert.ok(changes.includes('s1'));
  const second = new CliChatManager(fake.spawner as any, dir, launch);
  const back = second.snapshot('s1');
  assert.equal(back.conversationId, 'sess-9');
  const request = back.items.find(item => item.kind === 'user');
  assert.equal(request?.kind === 'user' && request.request?.model, 'original-model');
  assert.equal(request?.kind === 'user' && request.request?.effort, 'high');
  assert.deepEqual(back.items.filter((i) => i.kind !== 'tool').map((i) => (i as any).text), ['จำคำว่า KIWI', 'จำแล้ว']);
  second.send('s1', { agent: 'claude-code', cwd: process.cwd(), text: 'คำว่าอะไร' });
  const resumed = fake.calls[1].args;
  assert.equal(resumed[resumed.indexOf('--resume') + 1], 'sess-9');
  assert.ok(second.snapshot('s1').items.some((i) => i.id === 't2-user'), 'turn ids continue after a restart');
  fake.finish(fake.calls[1].proc, []);
  await settle(second, 's1');
  second.setConversation('s1', 'from-terminal');
  assert.equal(new CliChatManager(fake.spawner as any, dir, launch).conversationId('s1'), 'from-terminal');
  second.drop('s1');
  assert.equal(fsMod.existsSync(pathMod.join(dir, 's1.json')), false);
  fsMod.rmSync(dir, { recursive: true, force: true });
});

test('a CLI that is not installed is refused before the message joins the chat', () => {
  const fake = fakeSpawner();
  const chats = new CliChatManager(fake.spawner as any, undefined, () => { throw new Error('ยังไม่ได้ติดตั้ง Codex'); });
  assert.throws(() => chats.send('s9', { agent: 'codex', cwd: process.cwd(), text: 'สวัสดี' }), /ยังไม่ได้ติดตั้ง/);
  assert.deepEqual(chats.snapshot('s9'), { items: [], running: false, conversationId: undefined, activity: undefined, queued: [] }, 'not stuck as running');
  assert.equal(fake.calls.length, 0);
});

test('a CLI waiting silently for login times out without releasing its turn before close', async () => {
  const fake = fakeSpawner();
  const chats = new CliChatManager(fake.spawner as any, undefined, launch, { startup: 10, turn: 1000 });
  chats.send('hung', { agent: 'antigravity', cwd: process.cwd(), text: 'hello' });
  const proc = fake.calls[0].proc;
  let killed = 0;
  proc.kill = () => { killed++; return true; };
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(killed, 1);
  assert.equal(chats.isRunning('hung'), true, 'still owned until termination is confirmed');
  proc.emit('close', 1);
  await settle(chats, 'hung');
  assert.equal(chats.isRunning('hung'), false);
  assert.match((chats.snapshot('hung').items.at(-1) as any).text, /บัญชี.*Terminal/);
});

test('a selected project skill is sent to the CLI with the chosen model while the user message stays readable', async () => {
  const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-skill-'));
  const dir = path.join(root, '.agents/skills/review');
  fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: review\n---\nReview the project');
  const fake = fakeSpawner(), chats = new CliChatManager(fake.spawner as any, undefined, launch);
  try {
    chats.send('skill', { agent: 'codex', cwd: root, text: '/skill review ตรวจไฟล์', model: 'chosen-model', effort: 'high' });
    const call = fake.calls[0];
    assert.equal(call.args[call.args.indexOf('--model') + 1], 'chosen-model');
    assert.ok(call.args.includes('model_reasoning_effort="high"'));
    assert.match(call.stdin, /SKILL\.md/); assert.match(call.stdin, /ตรวจไฟล์/);
    assert.equal((chats.snapshot('skill').items[0] as any).text, '/skill review ตรวจไฟล์');
    fake.finish(call.proc, [{ type: 'turn.completed' }]); await settle(chats, 'skill');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('task lists from each CLI become one live checklist per turn', () => {
  const [claude] = lines('claude-code', [{ type: 'assistant', message: { id: 'm', content: [{ type: 'tool_use', id: 'tw', name: 'TodoWrite', input: { todos: [
    { content: 'อ่านโค้ด', status: 'completed', activeForm: 'กำลังอ่านโค้ด' }, { content: 'แก้บั๊ก', status: 'in_progress' }, { content: 'รันเทสต์', status: 'pending' }] } }] } }]);
  assert.deepEqual(claude.items, [{ id: 't1-todos', kind: 'todos', todos: [
    { text: 'อ่านโค้ด', status: 'completed' }, { text: 'แก้บั๊ก', status: 'in_progress' }, { text: 'รันเทสต์', status: 'pending' }] }], 'TodoWrite is a checklist, not a tool row');
  const [codex] = lines('codex', [{ type: 'item.updated', item: { id: 'p', type: 'todo_list', status: 'in_progress', items: [{ text: 'a', completed: true }, { text: 'b', completed: false }, { text: 'c', completed: false }] } }]);
  assert.deepEqual((codex.items![0] as any).todos.map((t: any) => t.status), ['completed', 'in_progress', 'pending'], 'the first open Codex entry is the one in progress');
  const [open] = lines('opencode', [{ type: 'tool_use', part: { id: 'x', tool: 'todowrite', state: { status: 'completed', input: { todos: [{ content: 'ทำ', status: 'pending' }] } } } }]);
  assert.equal((open.items![0] as any).kind, 'todos');
});

test('tool screenshots come back as thumbnails; token counts add up without double counting', () => {
  const png = 'iVBORw0KGgo=';
  const [call, result] = lines('claude-code', [
    { type: 'assistant', message: { id: 'm1', usage: { output_tokens: 40 }, content: [{ type: 'tool_use', id: 'shot', name: 'mcp__browser__screenshot', input: {} }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'shot', content: [{ type: 'text', text: 'captured' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: png } }] }] } },
  ]);
  assert.equal(call.outputTokens, 40);
  assert.deepEqual((result.items![0] as any).images, [`data:image/png;base64,${png}`]);
  const repeated = lines('claude-code', [
    { type: 'assistant', message: { id: 'm2', usage: { output_tokens: 10 }, content: [{ type: 'text', text: 'a' }] } },
    { type: 'assistant', message: { id: 'm2', usage: { output_tokens: 25 }, content: [{ type: 'text', text: 'b' }] } },
  ]);
  assert.deepEqual(repeated.map((u) => u.outputTokens), [10, 15], 'one message is counted once even when repeated per block');
  assert.equal(lines('codex', [{ type: 'turn.completed', usage: { output_tokens: 70, reasoning_output_tokens: 30 } }])[0].outputTokens, 100);
  assert.equal(lines('antigravity', [{ event: 'step_update', step_update: { step_index: 2, state: 'DONE', step_type: 'agent_response', usage: { output_tokens: 12, thinking_tokens: 8 } } }])[0].outputTokens, 20);
  assert.equal(lines('opencode', [{ type: 'step_finish', part: { tokens: { output: 5, reasoning: 1 } } }])[0].outputTokens, 6);
});

test('permission modes map to each CLI\'s own read-only / edit / auto switches', () => {
  const arg = (agent: string, permission?: any) => chatArguments(agent, { prompt: 'x', permission });
  assert.ok(arg('claude-code', 'read').join(' ').includes('--permission-mode plan'));
  const allowed = (permission?: any) => { const args = arg('claude-code', permission); return args[args.indexOf('--allowedTools') + 1].split(','); };
  assert.ok(!allowed('edit').includes('Bash'), 'edit may change files but not run commands');
  assert.ok(allowed().includes('Bash'), 'auto (the default) also runs commands');
  for (const mode of ['read', 'edit', 'auto'])
    assert.deepEqual(allowed(mode).filter((tool) => tool.startsWith('Web')), ['WebSearch', 'WebFetch'], `${mode}: -p cannot ask, so web search/fetch are allowed up front`);
  assert.ok(arg('codex', 'read').includes('sandbox_mode="read-only"'));
  assert.ok(arg('codex', 'auto').includes('sandbox_mode="workspace-write"'));
  assert.ok(arg('codex', 'auto').includes('--approve-for-me'));
  assert.ok(arg('codex').includes('--approve-for-me'), 'the default mode uses native automatic review');
  assert.ok(!arg('codex', 'auto').includes('--dangerously-bypass-approvals-and-sandbox'));
  for (const mode of ['read', 'edit', 'full']) assert.ok(!arg('codex', mode).includes('--approve-for-me'));
  assert.ok(arg('codex', 'review').includes('--approve-for-me'));
  assert.ok(arg('codex', 'review').includes('sandbox_mode="workspace-write"'));
  assert.ok(!arg('codex', 'review').includes('--dangerously-bypass-approvals-and-sandbox'));
  const resumeReview = chatArguments('codex', { prompt: 'x', permission: 'review', conversationId: 'thread' });
  assert.ok(resumeReview.indexOf('--approve-for-me') < resumeReview.indexOf('resume'));
  assert.ok(arg('codex', 'full').includes('--dangerously-bypass-approvals-and-sandbox'));
  assert.ok(!arg('codex', 'full').includes('sandbox_mode="workspace-write"'));
  for (const provider of ['claude-code', 'antigravity', 'opencode']) {
    assert.throws(() => arg(provider, 'review'), /ไม่รองรับ/);
  }
  assert.ok(arg('claude-code', 'full').includes('bypassPermissions'));
  assert.throws(() => arg('claude-code', 'ask'), /live/);
  for (const provider of ['antigravity', 'opencode']) assert.throws(() => arg(provider, 'full'), /ไม่รองรับ/);
  assert.ok(arg('opencode', 'approve_all').includes('--auto'));
  assert.ok(arg('antigravity', 'approve_all').includes('--dangerously-skip-permissions'));
  assert.throws(() => arg('codex', 'approve_all'), /ไม่รองรับ/);
  assert.ok(arg('antigravity', 'read').join(' ').includes('--mode plan'));
  assert.ok(!arg('antigravity', 'edit').includes('--dangerously-skip-permissions'));
  assert.ok(arg('opencode', 'read').join(' ').includes('--agent plan'));
});

test('Ctrl+Enter queues behind a running turn; the queue sends in order, can be edited, and a stop pauses it', async () => {
  const fake = fakeSpawner();
  const chats = new CliChatManager(fake.spawner as any, undefined, launch);
  const seen: any[] = [];
  chats.subscribe('q', (m) => seen.push(m));
  assert.equal(chats.send('q', { agent: 'codex', cwd: process.cwd(), text: 'งานแรก' }), 'sent');
  assert.ok(chats.snapshot('q').activity, 'a running turn reports when it started');
  assert.throws(() => chats.send('q', { agent: 'codex', cwd: process.cwd(), text: 'แทรก' }), /Ctrl\+Enter/);
  assert.equal(chats.send('q', { agent: 'codex', cwd: process.cwd(), text: 'งานสอง' }, { queue: true }), 'queued');
  assert.equal(chats.send('q', { agent: 'codex', cwd: process.cwd(), text: 'context\nงานสาม', draftText: '  งานสาม\n' }, { queue: true }), 'queued');
  const third = chats.snapshot('q').queued[1].id;
  assert.deepEqual(chats.unqueue('q', third), { text: '  งานสาม\n' });
  assert.equal(chats.unqueue('q', third), undefined);
  assert.deepEqual(chats.snapshot('q').queued.map((q) => q.text), ['งานสอง']);
  fake.finish(fake.calls[0].proc, [{ type: 'turn.completed', usage: { output_tokens: 9 } }]);
  for (let i = 0; i < 100 && fake.calls.length < 2; i++) await settle();
  assert.equal(fake.calls.length, 2, 'the queued message starts once the first turn ends');
  assert.match(fake.calls[1].stdin, /งานสอง/);
  assert.deepEqual(chats.snapshot('q').queued, []);
  assert.ok(seen.some((m) => m.type === 'activity' && m.activity?.outputTokens === 9), 'token counts stream to viewers');
  chats.send('q', { agent: 'codex', cwd: process.cwd(), text: 'รอหลังหยุด' }, { queue: true });
  chats.cancel('q');
  fake.calls[1].proc.emit('close', 1);
  await settle(chats, 'q');
  await settle();
  assert.equal(fake.calls.length, 2, 'stopping pauses the queue');
  assert.equal(chats.snapshot('q').queued.length, 1);
  assert.equal(chats.sendNext('q'), true);
  assert.equal(fake.calls.length, 3);
  const user = chats.snapshot('q').items.filter((i) => i.kind === 'user').at(-1) as any;
  assert.equal(user.text, 'รอหลังหยุด');
});

test('Enter while answering interrupts: the turn stops and the new message goes first, ahead of the queue', async () => {
  const fake = fakeSpawner();
  const chats = new CliChatManager(fake.spawner as any, undefined, launch);
  chats.send('i', { agent: 'codex', cwd: process.cwd(), text: 'งานยาว' });
  chats.send('i', { agent: 'codex', cwd: process.cwd(), text: 'ในคิว' }, { queue: true });
  assert.equal(chats.send('i', { agent: 'codex', cwd: process.cwd(), text: 'เปลี่ยนแผน' }, { interrupt: true }), 'interrupted');
  assert.deepEqual(chats.snapshot('i').queued.map((q) => q.text), ['เปลี่ยนแผน', 'ในคิว']);
  fake.calls[0].proc.emit('close', 1);
  for (let i = 0; i < 100 && fake.calls.length < 2; i++) await settle();
  assert.equal(fake.calls.length, 2, 'the interrupting message starts as soon as the old turn exits');
  assert.match(fake.calls[1].stdin, /เปลี่ยนแผน/);
  assert.ok(chats.snapshot('i').items.some((item) => item.kind === 'notice' && item.text === 'หยุดเพื่อรับข้อความใหม่'));
  assert.deepEqual(chats.snapshot('i').queued.map((q) => q.text), ['ในคิว']);
});

test('a stop pressed while an interrupt waits keeps the queue paused', async () => {
  const fake = fakeSpawner();
  const chats = new CliChatManager(fake.spawner as any, undefined, launch);
  chats.send('j', { agent: 'codex', cwd: process.cwd(), text: 'งานยาว' });
  chats.send('j', { agent: 'codex', cwd: process.cwd(), text: 'เปลี่ยนแผน' }, { interrupt: true });
  chats.cancel('j');
  fake.calls[0].proc.emit('close', 1);
  await settle(chats, 'j');
  await settle();
  assert.equal(fake.calls.length, 1);
  assert.deepEqual(chats.snapshot('j').queued.map((q) => q.text), ['เปลี่ยนแผน']);
});

test('Antigravity and Claude ask mode wire browser/computer MCP tools and classify tool kinds accurately', (t) => {
  setBrowserBase('http://127.0.0.1:3999');
  t.after(() => { cleanupAntigravityBrowserConfig('agy-chat-test'); setBrowserBase(''); });

  const agyArgs = chatArguments('antigravity', { prompt: 'open page', chatId: 'agy-chat-test' });
  const addDirIdx = agyArgs.indexOf('--add-dir');
  assert.ok(addDirIdx >= 0, 'antigravity receives --add-dir plugin mount');
  assert.equal(agyArgs.at(-1), '--print=open page', '--print remains the final argument');
  const pluginDir = path.join(agyArgs[addDirIdx + 1], '.agents', 'plugins', BROWSER_MCP);
  assert.ok(fs.existsSync(path.join(pluginDir, 'plugin.json')));
  const mcpJson = JSON.parse(fs.readFileSync(path.join(pluginDir, 'mcp_config.json'), 'utf8'));
  assert.ok(mcpJson.mcpServers[BROWSER_MCP], 'mcp_config.json registers superai-browser');
  const rulesText = fs.readFileSync(path.join(pluginDir, 'rules', 'AGENTS.md'), 'utf8');
  assert.match(rulesText, /browser_open/);
  assert.match(rulesText, /computer_request_access/);

  const claudeAsk = claudeLiveArguments({ permission: 'ask', chatId: 'claude-ask-test' });
  assert.equal(claudeAsk[claudeAsk.indexOf('--permission-mode') + 1], 'default');
  const claudeAskTools = claudeAsk[claudeAsk.indexOf('--allowedTools') + 1].split(',');
  assert.ok(claudeAskTools.includes(`mcp__${BROWSER_MCP}__browser_open`) && claudeAskTools.includes(`mcp__${BROWSER_MCP}__computer_request_access`));
  for (const tool of ['browser_eval', 'browser_upload']) assert.ok(!claudeAskTools.includes(`mcp__${BROWSER_MCP}__${tool}`), `${tool} asks the user first`);
  assert.ok(claudeAsk.includes('--mcp-config'));

  const claudeAuto = claudeLiveArguments({ permission: 'auto', chatId: 'claude-auto-test' });
  const claudeAutoTools = claudeAuto[claudeAuto.indexOf('--allowedTools') + 1].split(',');
  assert.ok(claudeAutoTools.includes('Bash'));
  assert.ok(claudeAutoTools.includes(`mcp__${BROWSER_MCP}`));
  assert.ok(!claudeAuto.includes('bypassPermissions'));

  const opencode = JSON.parse(withOpenCodeBrowser('{"permission":{"bash":"ask"}}', 'opencode-auto-test')!);
  assert.equal(opencode.mcp[BROWSER_MCP].enabled, true);
  assert.equal(opencode.permission.bash, 'ask', 'MCP registration preserves user shell rules');

  assert.equal(toolKind('browser_open'), 'web');
  assert.equal(toolKind('browser_click'), 'web');
  assert.equal(toolKind('computer_move'), 'other');
  assert.equal(toolKind('computer_ui_find'), 'other');
  assert.equal(toolTitle('call_mcp_tool', { ToolName: 'browser_open', Arguments: { url: 'https://example.com' } }), 'browser_open · https://example.com');
  assert.equal(toolTitle('mcp__superai-browser__computer_focus_window', { app: 'Notepad' }), 'computer_focus_window · Notepad');

  const antigravityMcpStep = lines('antigravity', [
    { event: 'step_update', step_update: { step_index: 1, state: 'ACTIVE', step_type: 'tool', tool_name: 'call_mcp_tool', tool_info: { parameters: { ServerName: BROWSER_MCP, ToolName: 'browser_open', Arguments: { url: 'https://example.com' } } } } },
  ]);
  assert.deepEqual(antigravityMcpStep[0].items, [{ id: 't1-s1', kind: 'tool', tool: 'web', title: 'browser_open · https://example.com', output: undefined, status: 'running' }]);
});

test('parseGoDurationMs parses Go duration strings and rejects malformed values', () => {
  assert.equal(parseGoDurationMs('10m0s'), 600_000);
  assert.equal(parseGoDurationMs('1h5m30s'), 3_930_000);
  assert.equal(parseGoDurationMs('90s'), 90_000);
  assert.equal(parseGoDurationMs('500ms'), 500);
  assert.equal(parseGoDurationMs('1m30.5s'), 90_500);
  assert.equal(parseGoDurationMs(''), undefined);
  assert.equal(parseGoDurationMs('10minutes'), undefined);
  assert.equal(parseGoDurationMs('0s'), undefined);
});

test('Antigravity stale replayed trajectory errors are suppressed without hiding real failures', () => {
  const stale = 'API error (attempt 1): request failed: stream idle timeout (10m0s): context deadline exceeded';

  // 1a. Completed turn with inline text_delta on DONE agent_response
  {
    let t = 1_000;
    const parse = chatParser('antigravity', 't1', { now: () => t });
    parse(JSON.stringify({ event: 'init', conversation_id: 'conv-1' }));
    t += 5_000;
    parse(JSON.stringify({ event: 'step_update', step_update: { step_index: 1, state: 'DONE', step_type: 'agent_response', text_delta: 'เสร็จแล้วครับ' } }));
    const res = parse(JSON.stringify({ event: 'result', result: { status: 'ERROR', error: { message: stale }, response: 'เสร็จแล้วครับ' } }));
    assert.equal(res.done, true);
    assert.equal(res.error, undefined);
    assert.equal(res.ignoredError, stale);
  }

  // 1b. Completed turn with ACTIVE text_delta followed by DONE usage-only update (plus empty thinking block)
  {
    let t = 1_000;
    const parse = chatParser('antigravity', 't2', { now: () => t });
    parse(JSON.stringify({ event: 'init', conversation_id: 'conv-1' }));
    t += 2_000;
    parse(JSON.stringify({ event: 'step_update', step_update: { step_index: 1, state: 'DONE', step_type: 'agent_response' } }));
    t += 3_000;
    parse(JSON.stringify({ event: 'step_update', step_update: { step_index: 2, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'คำตอบจริง' } }));
    parse(JSON.stringify({ event: 'step_update', step_update: { step_index: 2, state: 'DONE', step_type: 'agent_response', usage: { output_tokens: 12 } } }));
    const res = parse(JSON.stringify({ event: 'result', result: { status: 'ERROR', error: { message: stale } } }));
    assert.equal(res.done, true);
    assert.equal(res.error, undefined);
    assert.equal(res.ignoredError, stale);
  }

  // 2. Resumed /compact turn completing in 28s with no agent_response
  {
    let t = 10_000;
    const parse = chatParser('antigravity', 't3', { now: () => t, resumed: true, command: true, previousStaleError: stale });
    parse(JSON.stringify({ event: 'init', conversation_id: 'conv-1' }));
    t += 28_000;
    const res = parse(JSON.stringify({ event: 'result', result: { status: 'ERROR', error: { message: stale } } }));
    assert.equal(res.done, true);
    assert.equal(res.error, undefined);
    assert.equal(res.ignoredError, stale);
  }

  // 3a. Genuine stream idle timeout after 10m is NEVER suppressed (even on resumed chat with matching previousStaleError)
  {
    let t = 10_000;
    const parse = chatParser('antigravity', 't4', { now: () => t, resumed: true, previousStaleError: stale });
    parse(JSON.stringify({ event: 'init', conversation_id: 'conv-1' }));
    t += 600_000;
    const res = parse(JSON.stringify({ event: 'result', result: { status: 'ERROR', error: { message: stale } } }));
    assert.equal(res.error, stale);
    assert.equal(res.done, undefined);
    assert.equal(res.ignoredError, undefined);
  }

  // 3b. Mid-turn error after a tool step is NEVER suppressed
  {
    let t = 1_000;
    const parse = chatParser('antigravity', 't5', { now: () => t });
    parse(JSON.stringify({ event: 'init', conversation_id: 'conv-1' }));
    parse(JSON.stringify({ event: 'step_update', step_update: { step_index: 1, state: 'DONE', step_type: 'tool', tool_name: 'read_file', tool_info: { parameters: { Path: 'a.ts' }, output: 'ok' } } }));
    const res = parse(JSON.stringify({ event: 'result', result: { status: 'ERROR', error: { message: stale } } }));
    assert.equal(res.error, stale);
    assert.equal(res.ignoredError, undefined);
  }

  // 3c. Incomplete ACTIVE agent_response is NEVER suppressed
  {
    let t = 1_000;
    const parse = chatParser('antigravity', 't6', { now: () => t });
    parse(JSON.stringify({ event: 'init', conversation_id: 'conv-1' }));
    parse(JSON.stringify({ event: 'step_update', step_update: { step_index: 1, state: 'ACTIVE', step_type: 'agent_response', text_delta: 'ยังพิมพ์ไม่จบ...' } }));
    const res = parse(JSON.stringify({ event: 'result', result: { status: 'ERROR', error: { message: stale } } }));
    assert.equal(res.error, stale);
    assert.equal(res.ignoredError, undefined);
  }

  // 3d. Explicit step_type: error_message emitted in the current turn is NEVER suppressed
  {
    let t = 1_000;
    const parse = chatParser('antigravity', 't7', { now: () => t, resumed: true, previousStaleError: stale });
    parse(JSON.stringify({ event: 'init', conversation_id: 'conv-1' }));
    parse(JSON.stringify({ event: 'step_update', step_update: { step_index: 1, state: 'DONE', step_type: 'error_message' } }));
    const res = parse(JSON.stringify({ event: 'result', result: { status: 'ERROR', error: { message: stale } } }));
    assert.equal(res.error, stale);
    assert.equal(res.ignoredError, undefined);
  }

  // 3e. Non-attempt error (e.g. quota exceeded) is NEVER suppressed even after DONE agent_response
  {
    let t = 1_000;
    const parse = chatParser('antigravity', 't8', { now: () => t });
    parse(JSON.stringify({ event: 'init', conversation_id: 'conv-1' }));
    parse(JSON.stringify({ event: 'step_update', step_update: { step_index: 1, state: 'DONE', step_type: 'agent_response', text_delta: 'ข้อความ' } }));
    const res = parse(JSON.stringify({ event: 'result', result: { status: 'ERROR', error: { message: 'quota exceeded' } } }));
    assert.equal(res.error, 'quota exceeded');
    assert.equal(res.ignoredError, undefined);
  }
});

test('CliChatManager suppresses Antigravity stale trajectory replay across resumed turns even on non-zero exit', async () => {
  const stale = 'API error (attempt 1): request failed: stream idle timeout (10m0s): context deadline exceeded';
  const fake = fakeSpawner();
  const chats = new CliChatManager(fake.spawner as any, undefined, launch);

  // Turn 1: completed assistant response + stale result error + exit code 1 with stale stderr
  chats.send('agy-stale', { agent: 'antigravity', cwd: process.cwd(), text: 'สวัสดี' });
  fake.finish(fake.calls[0].proc, [
    { event: 'init', conversation_id: 'conv-stale' },
    { event: 'step_update', step_update: { step_index: 1, state: 'DONE', step_type: 'agent_response', text_delta: 'ตอบสำเร็จครับ' } },
    { event: 'result', result: { status: 'ERROR', error: { message: stale } } },
  ], 1, stale);
  await settle(chats, 'agy-stale');
  let items = chats.snapshot('agy-stale').items;
  assert.ok(items.some((i) => i.kind === 'assistant' && i.text === 'ตอบสำเร็จครับ'));
  assert.equal(items.filter((i) => i.kind === 'error').length, 0, 'Turn 1 should suppress stale replay and exit 1');

  // Turn 2: resumed /compact with stale result error + exit code 1
  chats.send('agy-stale', { agent: 'antigravity', cwd: process.cwd(), text: '/compact' });
  fake.finish(fake.calls[1].proc, [
    { event: 'init', conversation_id: 'conv-stale' },
    { event: 'result', result: { status: 'ERROR', error: { message: stale } } },
  ], 1, stale);
  await settle(chats, 'agy-stale');
  items = chats.snapshot('agy-stale').items;
  assert.equal(items.filter((i) => i.kind === 'error').length, 0, 'Turn 2 (/compact) should suppress replayed stale error');

  // Turn 3: real non-stale error produces an error item
  chats.send('agy-stale', { agent: 'antigravity', cwd: process.cwd(), text: 'ถามต่อ' });
  fake.finish(fake.calls[2].proc, [
    { event: 'init', conversation_id: 'conv-stale' },
    { event: 'result', result: { status: 'ERROR', error: { message: 'quota exceeded' } } },
  ], 1, 'quota exceeded');
  await settle(chats, 'agy-stale');
  items = chats.snapshot('agy-stale').items;
  assert.equal(items.filter((i) => i.kind === 'error').length, 1, 'Turn 3 real failure must surface as error');
  assert.match((items.find((i) => i.kind === 'error') as any).text, /quota exceeded/);
});
