import { createDefaultTools, type LLMProvider, type LLMMessage } from '@superai-rakkyxd/core';
import type { NewItem } from './CliChat.js';
import { tr } from './i18n.js';

/** What went wrong with the provider's request, in words the user can act on. */
export function explainApiError(error: any, name: string): Error {
  const detail = error?.detail ? ` · ${error.detail}` : '';
  if (error?.status === 0) return new Error(tr`เชื่อมต่อ ${name} ไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองใหม่`);
  if (error?.status === 401) return new Error(tr`${name} ไม่ยอมรับ API Key นี้ ตรวจว่าคัดลอกครบและ key ยังไม่ถูกยกเลิก` + detail);
  if (error?.status === 402 || error?.status === 429) return new Error(tr`${name} แจ้งว่าใช้ครบโควตาหรือเครดิตไม่พอ รอสักครู่หรือตรวจยอดกับผู้ให้บริการ` + detail);
  if (error?.status === 404) return new Error(tr`${name} ไม่พบรุ่นหรือที่อยู่ API นี้ ตรวจชื่อโมเดลและ Base URL` + detail);
  return error;
}

export async function runApiConversation(options: {
  provider: LLMProvider; cwd: string; signal: AbortSignal; prefix: string; permission: string;
  history: { kind: string; text?: string }[]; system?: string; onItem: (item: NewItem) => void;
}) {
  const { provider, cwd, signal, prefix, onItem } = options;
  let tools = createDefaultTools().filter(tool => options.permission === 'auto' ||
    (options.permission === 'edit' ? tool.name !== 'bash' && tool.name !== 'git' : ['view_file', 'glob_search', 'grep_search'].includes(tool.name)));
  const messages: LLMMessage[] = [
    { role: 'system', content: `You are the assistant in SuperAi. Reply in the user's language. Use only the tools you actually have, and check results before reporting a task done.\n${options.system || ''}` },
    ...options.history.filter(item => ['user', 'assistant'].includes(item.kind) && item.text?.trim()).slice(-40)
      .map(item => ({ role: item.kind as 'user' | 'assistant', content: item.text! })),
  ];
  const emit = (item: NewItem) => { if (!signal.aborted) onItem(item); };
  for (let step = 0; step < 20; step++) {
    signal.throwIfAborted();
    let text = '';
    const ask = () => provider.stream(messages, chunk => {
      text += chunk;
      emit({ id: `${prefix}-api-${step}`, kind: 'assistant', text });
    }, tools);
    const response = await ask().catch((error: any) => {
      // Many models only chat: asked again without tools they still answer.
      const noTools = tools.length && !text && [400, 404, 422, 501].includes(error?.status) && /tool|function/i.test(error.detail || '');
      if (!noTools || signal.aborted) throw explainApiError(error, provider.name);
      tools = [];
      emit({ id: `${prefix}-api-no-tools`, kind: 'notice', text: tr("รุ่นนี้ใช้เครื่องมือไม่ได้ จึงตอบเป็นข้อความอย่างเดียว อ่านหรือแก้ไฟล์ในโปรเจกต์ไม่ได้") });
      return ask().catch((again: any) => { throw explainApiError(again, provider.name); });
    });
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
