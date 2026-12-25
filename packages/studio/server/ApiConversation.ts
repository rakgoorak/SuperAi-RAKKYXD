import { createDefaultTools, type LLMProvider, type LLMMessage, type LLMResponse } from '@superai-rakkyxd/core';
import type { NewItem } from './CliChat.js';
import { attachmentRoom, loadAttachments } from './ApiAttachments.js';
import { tr } from './i18n.js';

/** True when a refused request reads like "this model takes no pictures"; services word it in many ways. */
const refusesPictures = (error: any) => [400, 404, 415, 422, 500, 501].includes(error?.status)
  && /image|vision|picture|multi-?modal|content\S* must be a string|expected (?:a )?string/i.test(error.detail || '');

/** What went wrong with the provider's request, in words the user can act on. */
export function explainApiError(error: any, name: string, pictures = false): Error {
  const detail = error?.detail ? ` · ${error.detail}` : '';
  if (pictures && refusesPictures(error)) return new Error(tr`${name} รับรูปที่แนบไม่ได้ เลือกโมเดลที่อ่านรูปได้ หรือส่งใหม่โดยไม่แนบรูป` + detail);
  if (error?.status === 413) return new Error(tr`${name} แจ้งว่าข้อความหรือไฟล์แนบใหญ่เกินไป ย่อรูปหรือส่งทีละน้อย` + detail);
  if (error?.status === 0) return new Error(tr`เชื่อมต่อ ${name} ไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองใหม่`);
  if (error?.status === 401) return new Error(tr`${name} ไม่ยอมรับ API Key นี้ ตรวจว่าคัดลอกครบและ key ยังไม่ถูกยกเลิก` + detail);
  if (error?.status === 402 || error?.status === 429) return new Error(tr`${name} แจ้งว่าใช้ครบโควตาหรือเครดิตไม่พอ รอสักครู่หรือตรวจยอดกับผู้ให้บริการ` + detail);
  if (error?.status === 404) return new Error(tr`${name} ไม่พบรุ่นหรือที่อยู่ API นี้ ตรวจชื่อโมเดลและ Base URL` + detail);
  return error;
}

export async function runApiConversation(options: {
  provider: LLMProvider; cwd: string; signal: AbortSignal; prefix: string; permission: string;
  history: { kind: string; text?: string; request?: { attachments?: string[] } }[]; system?: string; onItem: (item: NewItem) => void;
}) {
  const { provider, cwd, signal, prefix, onItem } = options;
  let tools = createDefaultTools().filter(tool => options.permission === 'auto' ||
    (options.permission === 'edit' ? tool.name !== 'bash' && tool.name !== 'git' : ['view_file', 'glob_search', 'grep_search'].includes(tool.name)));
  const emit = (item: NewItem) => { if (!signal.aborted) onItem(item); };
  const turns = options.history.filter(item => ['user', 'assistant'].includes(item.kind) && item.text?.trim()).slice(-40);
  const conversation: LLMMessage[] = turns.map(item => ({ role: item.kind as 'user' | 'assistant', content: item.text! }));
  // Files of this message first, then those of earlier ones as far as they fit, newest first.
  const room = attachmentRoom(), asked = turns.map(item => item.kind).lastIndexOf('user');
  for (let index = asked; index >= 0; index--) {
    const files = turns[index].kind === 'user' && turns[index].request?.attachments;
    if (!files || !files.length) continue;
    const loaded = await loadAttachments(files, room, index !== asked);
    signal.throwIfAborted();
    conversation[index].content += loaded.text;
    if (loaded.images.length) conversation[index].images = loaded.images;
    if (loaded.notices.length) emit({ id: `${prefix}-api-files`, kind: 'notice', text: loaded.notices.join('\n') });
  }
  const messages: LLMMessage[] = [
    { role: 'system', content: `You are the assistant in SuperAi. Reply in the user's language. Use only the tools you actually have, and check results before reporting a task done.\n${options.system || ''}` },
    ...conversation,
  ];
  const earlierPictures = () => conversation.filter((message, index) => index !== asked && message.images);
  for (let step = 0; step < 20; step++) {
    signal.throwIfAborted();
    let text = '';
    const ask = (): Promise<LLMResponse> => provider.stream(messages, chunk => {
      text += chunk;
      emit({ id: `${prefix}-api-${step}`, kind: 'assistant', text });
    }, tools).catch((error: any) => {
      if (!text && !signal.aborted) {
        // Many models only chat: asked again without tools they still answer.
        if (tools.length && [400, 404, 422, 501].includes(error?.status) && /tool|function/i.test(error.detail || '')) {
          tools = [];
          emit({ id: `${prefix}-api-no-tools`, kind: 'notice', text: tr("รุ่นนี้ใช้เครื่องมือไม่ได้ จึงตอบเป็นข้อความอย่างเดียว อ่านหรือแก้ไฟล์ในโปรเจกต์ไม่ได้") });
          return ask();
        }
        // A chat that moved to a model without pictures goes on without the earlier ones.
        if (refusesPictures(error) && earlierPictures().length && !conversation[asked]?.images) {
          for (const message of earlierPictures()) delete message.images;
          emit({ id: `${prefix}-api-no-pictures`, kind: 'notice', text: tr("รุ่นนี้อ่านรูปไม่ได้ จึงตอบโดยไม่เห็นรูปที่ส่งไปก่อนหน้า") });
          return ask();
        }
      }
      throw explainApiError(error, provider.name, !!conversation[asked]?.images);
    });
    const response = await ask();
    signal.throwIfAborted();
    if (response.text) emit({ id: `${prefix}-api-${step}`, kind: 'assistant', text: response.text });
    if (response.usage) emit({ id: `${prefix}-api-usage-${step}`, kind: 'notice', text: tr`Token จาก provider: input ${response.usage.promptTokens} · output ${response.usage.completionTokens}` });
    if (!response.toolCalls?.length) {
      if (!response.text.trim()) throw new Error(tr("ผู้ให้บริการส่งคำตอบว่างกลับมา ลองเลือกโมเดลอื่น"));
      return;
    }
    messages.push({ role: 'assistant', content: response.text, toolCalls: response.toolCalls });
    for (const call of response.toolCalls) {
      signal.throwIfAborted();
      const tool = tools.find(candidate => candidate.name === call.name);
      const kind = call.name === 'bash' || call.name === 'git' ? 'command' : /write|replace/.test(call.name) ? 'edit' : /search/.test(call.name) ? 'search' : 'read';
      const id = `${prefix}-api-tool-${step}-${call.id}`;
      const title = String(call.arguments?.filePath || call.arguments?.path || call.arguments?.file_path || call.arguments?.command || call.name).slice(0, 400);
      emit({ id, kind: 'tool', tool: kind, title, status: 'running' });
      let output: string, success = false;
      try {
        if (!tool) throw new Error(tr("เครื่องมือนี้ไม่ได้รับอนุญาตในโหมดที่เลือก"));
        const result = await tool.execute(call.arguments, { cwd, signal });
        success = result.success;
        output = result.success ? result.output : `${result.error || tr("เครื่องมือทำงานไม่สำเร็จ")}\n${result.output}`;
      } catch (error) { output = (error as Error).message; }
      signal.throwIfAborted();
      emit({ id, kind: 'tool', tool: kind, title, status: success ? 'done' : 'failed', output });
      messages.push({ role: 'tool', content: output.slice(0, 60000), toolCallId: call.id });
    }
  }
  throw new Error(tr("ทำงานครบขีดจำกัด 20 ขั้นตอนแล้ว กรุณาตรวจผลและส่งข้อความเพื่อทำต่อ"));
}
