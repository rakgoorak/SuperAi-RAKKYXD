import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runApiConversation } from '../server/ApiConversation.js';
import { MAX_PICTURE_BYTES, readPdf } from '../server/ApiAttachments.js';
import { CliChatManager } from '../server/CliChat.js';
import { AgentRunManager } from '../server/AgentRunManager.js';
import { cloudKeys } from '../server/CloudKeys.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

/** A small, real PDF; the lines of a page are split by a line break. Text outside the page would not be read. */
function pdf(pages: string[]) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const kids = pages.map(text => {
    const stream = text ? `BT /F1 12 Tf 40 760 Td ${text.split('\n').map(line => `(${line}) Tj 0 -14 Td`).join(' ')} ET` : '';
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${objects.length} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`);
    return `${objects.length} 0 R`;
  });
  objects[1] = `<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(' ')}] >>`;
  let body = '%PDF-1.4\n'; const at: number[] = [];
  objects.forEach((object, index) => { at.push(body.length); body += `${index + 1} 0 obj\n${object}\nendobj\n`; });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(body, 'latin1');
}
const refuse = (status: number, detail: string) => Object.assign(new Error(detail), { status, detail });

function folder() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'api-files-'));
  return { directory, save: (name: string, data: Buffer) => { const file = path.join(directory, name); fs.writeFileSync(file, data); return file; }, remove: () => fs.rmSync(directory, { recursive: true, force: true }) };
}
const run = (provider: any, history: any[], items: any[] = []) => runApiConversation({ provider: { name: 'My API', ...provider }, cwd: process.cwd(), signal: new AbortController().signal, prefix: 't1', permission: 'read', history, onItem: item => items.push(item) });

test('an API model gets the picture itself and the words of a PDF', async () => {
  const files = folder(), seen: any[] = [];
  try {
    await run({ stream: async (messages: any[]) => { seen.push(structuredClone(messages)); return { text: 'ok' }; } }, [
      { kind: 'user', text: 'look', request: { attachments: [files.save('photo.png', PNG), files.save('bill.pdf', pdf(['Total is 1250 baht', 'Thank you']))] } }]);
    const sent = seen[0].at(-1);
    assert.deepEqual(sent.images, [{ type: 'image/png', data: PNG.toString('base64') }]);
    assert.match(sent.content, /^look/);
    assert.match(sent.content, /bill\.pdf, 2 pages\]\n--- page 1 ---\nTotal is 1250 baht\n\n--- page 2 ---\nThank you/);
  } finally { files.remove(); }
});

test('earlier files stay in the chat, and one that is gone does not stop it', async () => {
  const files = folder(), seen: any[] = [];
  try {
    const history = [
      { kind: 'user', text: 'first', request: { attachments: [files.save('photo.png', PNG), path.join(files.directory, 'gone.png')] } },
      { kind: 'assistant', text: 'seen' }, { kind: 'user', text: 'and now?' }];
    await run({ stream: async (messages: any[]) => { seen.push(structuredClone(messages)); return { text: 'ok' }; } }, history);
    assert.equal(seen[0][1].images.length, 1);
    assert.match(seen[0][1].content, /no longer included: gone\.png/);
    assert.equal(seen[0].at(-1).content, 'and now?');
    await assert.rejects(run({ stream: async () => ({ text: 'ok' }) }, [{ kind: 'user', text: 'x', request: { attachments: [path.join(files.directory, 'gone.png')] } }]), /gone\.png/);
  } finally { files.remove(); }
});

test('a model that takes no pictures says so, and an older picture does not lock the chat', async () => {
  const files = folder();
  try {
    const attachments = [files.save('photo.png', PNG)];
    // The words of OpenRouter, DeepSeek, Groq and LM Studio.
    for (const [status, detail] of [[404, 'No endpoints found that support image input'], [400, 'messages[1]: unknown variant `image_url`, expected `text`'], [400, "'messages.1' : 'content' must be a string"], [400, 'Model does not support images. Please use a model that does.']] as const) {
      const provider = { stream: async (messages: any[]) => { if (messages.some(m => m.images)) throw refuse(status, detail); return { text: 'answer' }; } };
      await assert.rejects(run(provider, [{ kind: 'user', text: 'look', request: { attachments } }]), /รับรูปที่แนบไม่ได้/, detail);
      const items: any[] = [];
      await run(provider, [{ kind: 'user', text: 'look', request: { attachments } }, { kind: 'assistant', text: 'seen' }, { kind: 'user', text: 'next' }], items);
      assert.equal(items.at(-1).text, 'answer', detail);
      assert.ok(items.some(item => item.kind === 'notice' && /ไม่เห็นรูป/.test(item.text)));
    }
    // No tools and no pictures: both are left out, one after the other.
    let asked = 0;
    await run({ stream: async (messages: any[], _: any, tools: any[]) => {
      asked++;
      if (tools.length) throw refuse(400, 'tools are not supported');
      if (messages.some(m => m.images)) throw refuse(400, 'image input is not supported');
      return { text: 'answer' };
    } }, [{ kind: 'user', text: 'look', request: { attachments } }, { kind: 'user', text: 'next' }]);
    assert.equal(asked, 3);
  } finally { files.remove(); }
});

test('a file that cannot be sent is explained before anything is asked', async () => {
  const files = folder();
  try {
    const provider = { stream: async () => { throw new Error('must not be asked'); } };
    const attach = (...attachments: string[]) => run(provider, [{ kind: 'user', text: 'x', request: { attachments } }]);
    await assert.rejects(attach(files.save('scan.pdf', pdf(['']))), /ภาพสแกน/);
    await assert.rejects(attach(files.save('broken.pdf', Buffer.from('%PDF-1.4 nothing here'))), /broken\.pdf/);
    await assert.rejects(attach(files.save('notes.txt', Buffer.from('hello'))), /notes\.txt/);
    await assert.rejects(attach(files.save('huge.png', Buffer.concat([PNG, Buffer.alloc(MAX_PICTURE_BYTES)]))), /14 MB/);
  } finally { files.remove(); }
});

test('a long PDF is cut with a note to the user and the model', async () => {
  const files = folder(), items: any[] = [], seen: any[] = [];
  try {
    const file = files.save('long.pdf', pdf(Array.from({ length: 80 }, (_, index) => Array(45).fill(`${index + 1} ${'word '.repeat(8)}`).join('\n'))));
    const read = await readPdf(file);
    assert.equal(read.pages, 80); assert.ok(read.read < 80);
    await run({ stream: async (messages: any[]) => { seen.push(messages.at(-1).content); return { text: 'ok' }; } }, [{ kind: 'user', text: 'x', request: { attachments: [file] } }], items);
    assert.match(seen[0], /only the beginning is included/);
    assert.ok(items.some(item => item.kind === 'notice' && /80/.test(item.text)));
  } finally { files.remove(); }
});

test('an API room keeps the attached files with its message, also in the queue and after a restart', async () => {
  const files = folder(), seen: any[] = [];
  let finish: (() => void) | undefined;
  const options = { apiProvider: (id: string, model: string | undefined) => ({ name: id, model: model || '', generate: async () => ({ text: '' }),
    stream: async (messages: any[]) => { seen.push(structuredClone(messages)); if (seen.length === 1) await new Promise<void>(resolve => { finish = resolve; }); return { text: 'answer' }; } }) };
  const manager = new CliChatManager(undefined, files.directory, undefined, undefined, options);
  const until = async (ready: () => boolean) => { const end = Date.now() + 5000; while (!ready() && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 5)); assert.ok(ready()); };
  try {
    const photo = files.save('photo.png', PNG), base = { agent: 'openrouter', cwd: files.directory, permission: 'read' as const };
    manager.send('room', { ...base, text: 'one', attachments: [photo] });
    await until(() => !!finish);
    assert.equal(manager.send('room', { ...base, text: 'two', attachments: [photo] }, { queue: true }), 'queued');
    assert.deepEqual(manager.snapshot('room').queued[0].attachments, ['photo.png']);
    finish!();
    await until(() => seen.length === 2 && !manager.isRunning('room'));
    assert.equal(seen[1].filter((message: any) => message.images).length, 2);
    const restored = new CliChatManager(undefined, files.directory, undefined, undefined, options);
    assert.deepEqual((restored.snapshot('room').items.find(item => item.kind === 'user') as any).attachments, ['photo.png']);
    restored.send('room', { ...base, text: 'three' });
    await until(() => seen.length === 3 && !restored.isRunning('room'));
    assert.equal(seen[2].filter((message: any) => message.images).length, 2);
  } finally { manager.stopAll(); files.remove(); }
});

test('an API model in a multi-AI chat gets the same files', async () => {
  const files = folder(), seen: any[] = [], original = { create: cloudKeys.create, key: cloudKeys.key };
  let refused = false;
  cloudKeys.key = () => 'key';
  cloudKeys.create = (() => ({ name: 'OpenRouter', model: 'm', stream: async (messages: any[]) => {
    seen.push(structuredClone(messages));
    if (refused) throw refuse(404, 'No endpoints found that support image input');
    return { text: 'answer' };
  } })) as any;
  try {
    const manager = new AgentRunManager(path.join(files.directory, 'runs.json'));
    const ask = async () => {
      const run = manager.startChat('p', files.directory, { prompt: 'look', panel: [{ name: 'API', provider: 'openrouter', model: 'm', effort: '' }], attachments: [files.save('photo.png', PNG), files.save('bill.pdf', pdf(['Total is 1250 baht']))] } as any);
      const end = Date.now() + 5000;
      while (manager.list('p').find(item => item.id === run.id)!.status === 'running' && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 5));
      return manager.list('p').find(item => item.id === run.id)!;
    };
    assert.equal((await ask()).status, 'completed');
    const asked = seen[0].find((message: any) => message.role === 'user');
    assert.equal(asked.images.length, 1);
    assert.match(asked.content, /Total is 1250 baht/);
    refused = true;
    const failed = await ask();
    assert.match(JSON.stringify(failed), /รับรูปที่แนบไม่ได้/);
  } finally { Object.assign(cloudKeys, original); files.remove(); }
});
