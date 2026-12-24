import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { CliChatManager } from '../server/CliChat.js';
import { TerminalSessionManager } from '../server/TerminalSessionManager.js';
import { finishedRooms, roomState } from '../client/src/roomState.js';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (check: () => boolean) => { for (let i = 0; i < 300 && !check(); i++) await wait(15); assert.ok(check(), 'condition reached'); };

test('a chat room says when the AI works, when it waits for the user, and nothing when it is quiet', async () => {
  let say = (_event: unknown) => {};
  const chats = new CliChatManager((() => {
    const proc: any = new EventEmitter();
    proc.stdout = new PassThrough(); proc.stderr = new PassThrough(); proc.stdin = new PassThrough();
    proc.exitCode = null; proc.kill = () => true;
    say = (event) => proc.stdout.write(JSON.stringify(event) + '\n');
    return proc;
  }) as any, undefined, (id: string, args: string[]) => ({ command: id, args }));
  const send = (text: string) => chats.send('a', { agent: 'claude-code', cwd: process.cwd(), text });
  const reply = (id: string, text: string) => { say({ type: 'assistant', message: { id, content: [{ type: 'text', text }] } }); say({ type: 'result', subtype: 'success', is_error: false, result: '' }); };

  assert.equal(chats.activityOf('a'), undefined);
  send('เริ่ม');
  assert.equal(chats.activityOf('a'), 'working');
  say({ type: 'control_request', request_id: 'r1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'npm test' } } });
  await until(() => chats.activityOf('a') === 'waiting');
  chats.answerPermission('a', 'r1', 'allow');
  await until(() => chats.activityOf('a') === 'working');
  reply('m1', 'เสร็จแล้ว');
  await until(() => chats.activityOf('a') === undefined);

  // The turn is over, but the AI asked something: the room still needs the user, until they write anything.
  send('ต่อ');
  reply('m2', 'ขอถามก่อน\n\n```superai-questions\n' + JSON.stringify({ questions: [{ question: 'สีไหน?', options: ['แดง', 'เขียว'] }] }) + '\n```');
  await until(() => !chats.isRunning('a') && chats.activityOf('a') === 'waiting');
  send('แล้วแต่เลย');
  assert.equal(chats.activityOf('a'), 'working');
  reply('m3', 'ได้ครับ');
  await until(() => chats.activityOf('a') === undefined);
});

test('a terminal counts as working when the CLI prints, not when it echoes what is typed', async () => {
  const manager = new TerminalSessionManager();
  const script = "process.stdin.on('data', d => { process.stdout.write(d); setTimeout(() => process.stdout.write('answer'), 900); })";
  const open = (agentType: string) => manager.spawnSession({ name: agentType, agentType, command: process.execPath, args: ['-e', script], forcePipe: true });
  const cli = open('claude-code'), shell = open('terminal');
  try {
    await wait(500);
    for (const s of [cli, shell]) manager.writeInput(s.id, 'hello\r');
    await until(() => cli.bufferedOutput.includes('hello'));
    if (!cli.bufferedOutput.includes('answer')) assert.equal(manager.isAnswering(cli.id), false, 'the echo is not an answer');
    await until(() => cli.bufferedOutput.includes('answer') && shell.bufferedOutput.includes('answer'));
    assert.equal(manager.isAnswering(cli.id), true);
    assert.equal(manager.isAnswering(shell.id), false, 'a plain terminal has no AI');
    assert.equal(manager.isAnswering(cli.id, 0), false, 'and it is quiet again after a while');
  } finally { manager.killAll(); }
});

test('the mark after a room name', () => {
  const chat = { status: 'running', agentType: 'claude-code', view: 'chat' } as const;
  assert.equal(roomState(chat), '');
  assert.equal(roomState({ ...chat, activity: 'waiting' }, true), 'waiting', 'what needs an answer comes first');
  assert.equal(roomState(chat, true), 'done');
  assert.equal(roomState({ ...chat, status: 'exited' }), '', 'a chat needs no running program');
  assert.equal(roomState({ ...chat, view: 'terminal', status: 'exited' }), 'off');
  assert.equal(roomState({ ...chat, status: 'error' }, true), 'error');
  const before = new Map([['a', 'working'], ['b', 'working'], ['c', 'working'], ['d', undefined]]);
  assert.deepEqual(finishedRooms(before, [{ id: 'a' }, { id: 'b' }, { id: 'c', activity: 'waiting' }, { id: 'd' }], new Set(['b'])), ['a'], 'only rooms that finished out of sight');
});
