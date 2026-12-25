import { credentialEndpoint, redactCredential } from './CredentialTransport.js';
import { BaseProvider, LLMMessage, LLMResponse, ToolCall } from './BaseProvider.js';
import { ToolDefinition } from '../tools/BaseTool.js';

export interface OpenAiCompatibleProviderOptions {
  providerId?: 'deepseek' | 'groq' | 'openrouter' | 'openai' | string;
  /** What the user calls it, for messages; the id when left out. */
  name?: string;
  apiKey?: string;
  baseURL?: string;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  approvedOrigins?: readonly string[];
  signal?: AbortSignal;
  throwErrors?: boolean;
}

export const APPROVED_OPENAI_COMPATIBLE_ORIGINS = [
  'https://api.openai.com',
  'https://api.deepseek.com',
  'https://api.groq.com',
  'https://openrouter.ai',
] as const;

function getDefaultBaseURL(providerId?: string): string {
  switch (providerId?.toLowerCase()) {
    case 'deepseek':
      return 'https://api.deepseek.com/v1';
    case 'groq':
      return 'https://api.groq.com/openai/v1';
    case 'openrouter':
      return 'https://openrouter.ai/api/v1';
    case 'openai':
    default:
      return 'https://api.openai.com/v1';
  }
}

function getDefaultModel(providerId?: string): string {
  switch (providerId?.toLowerCase()) {
    case 'deepseek':
      return 'deepseek-chat';
    case 'groq':
      return 'llama-3.3-70b-versatile';
    case 'openrouter':
      return 'deepseek/deepseek-r1';
    case 'openai':
    default:
      return 'gpt-4o';
  }
}

function resolveApiKey(options: OpenAiCompatibleProviderOptions): string {
  if (options.apiKey !== undefined) return options.apiKey;
  const id = options.providerId?.toLowerCase();
  switch (id) {
    case 'deepseek':
      return process.env.DEEPSEEK_API_KEY || '';
    case 'groq':
      return process.env.GROQ_API_KEY || '';
    case 'openrouter':
      return process.env.OPENROUTER_API_KEY || '';
    case 'openai':
      return process.env.OPENAI_API_KEY || '';
    default:
      return process.env.OPENAI_API_KEY || '';
  }
}

function getEnvKeyName(providerId?: string): string {
  switch (providerId?.toLowerCase()) {
    case 'deepseek':
      return 'DEEPSEEK_API_KEY';
    case 'groq':
      return 'GROQ_API_KEY';
    case 'openrouter':
      return 'OPENROUTER_API_KEY';
    case 'openai':
    default:
      return 'OPENAI_API_KEY';
  }
}

/** A refused or failed request. `status` is the HTTP status, 0 when the provider was not reached. */
export class ProviderRequestError extends Error {
  constructor(message: string, readonly status: number, readonly detail = '') { super(message); }
}

/** The provider's own words in an error answer: "model not found" helps, "request failed" does not. */
function errorDetail(body: unknown): string {
  const value = body as any, found = value?.error?.message ?? value?.error ?? value?.message ?? value?.detail ?? value;
  return (typeof found === 'string' ? found : found ? JSON.stringify(found) : '').replace(/\s+/g, ' ').trim().slice(0, 400);
}

async function* readSseLines(response: Response): AsyncGenerator<string, void, unknown> {
  if (!response.body) {
    const text = await response.text();
    for (const line of text.split('\n')) {
      yield line;
    }
    return;
  }

  const decoder = new TextDecoder('utf-8');

  if (typeof (response.body as any)[Symbol.asyncIterator] === 'function') {
    let buffer = '';
    for await (const chunk of response.body as any) {
      buffer += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        yield line;
      }
    }
    buffer += decoder.decode();
    if (buffer) {
      for (const line of buffer.split('\n')) {
        yield line;
      }
    }
    return;
  }

  if (typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    let buffer = '';
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += typeof value === 'string' ? value : decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          yield line;
        }
      }
      buffer += decoder.decode();
      if (buffer) {
        for (const line of buffer.split('\n')) {
          yield line;
        }
      }
    } finally {
      reader.releaseLock?.();
    }
    return;
  }

  const text = await response.text();
  for (const line of text.split('\n')) {
    yield line;
  }
}

export class OpenAiCompatibleProvider extends BaseProvider {
  public readonly name: string;
  public readonly providerId: string;
  public model: string;
  public baseURL: string;
  protected apiKey: string;
  public temperature?: number;
  public maxTokens?: number;
  protected allowUnauthenticated = false;
  private approvedOrigins: readonly string[];
  private signal?: AbortSignal;
  private throwErrors: boolean;

  constructor(options: OpenAiCompatibleProviderOptions = {}) {
    super();
    this.providerId = options.providerId || 'openai_compatible';
    this.name = options.name || this.providerId;
    this.baseURL = options.baseURL || getDefaultBaseURL(options.providerId);
    this.model = options.model || getDefaultModel(options.providerId);
    this.apiKey = resolveApiKey(options);
    this.temperature = options.temperature;
    this.maxTokens = options.maxTokens;
    this.approvedOrigins = options.approvedOrigins ?? APPROVED_OPENAI_COMPATIBLE_ORIGINS;
    this.signal = options.signal;
    this.throwErrors = options.throwErrors === true;
  }

  private isLocal(): boolean {
    return this.baseURL.includes('localhost') || this.baseURL.includes('127.0.0.1');
  }

  private getRequestHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}),
    };
    if (this.providerId === 'openrouter' || this.baseURL.includes('openrouter.ai')) {
      headers['HTTP-Referer'] = 'https://superai.app';
      headers['X-Title'] = 'SuperAi';
    }
    return headers;
  }

  private requestBody(messages: LLMMessage[], tools?: ToolDefinition[]): Record<string, any> {
    const formattedTools = this.formatToolsForOpenAI(tools);
    return {
      model: this.model,
      messages: messages.map((m) => ({
        role: m.role,
        // Plain text stays a string: servers without pictures know no other form.
        content: m.images?.length
          ? [{ type: 'text', text: m.content }, ...m.images.map((image) => ({ type: 'image_url', image_url: { url: `data:${image.type};base64,${image.data}` } }))]
          : m.content,
        tool_call_id: m.toolCallId,
        tool_calls: m.toolCalls?.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: { name: tc.name, arguments: JSON.stringify(tc.arguments) },
        })),
      })),
      ...(this.temperature !== undefined ? { temperature: this.temperature } : {}),
      ...(this.maxTokens !== undefined ? { max_tokens: this.maxTokens } : {}),
      ...(formattedTools?.length ? { tools: formattedTools } : {}),
    };
  }

  private async post(body: Record<string, any>): Promise<Response> {
    const endpoint = `${this.baseURL.replace(/\/+$/, '')}/chat/completions`;
    if (this.apiKey && !this.isLocal()) credentialEndpoint(endpoint, this.approvedOrigins);
    const res = await fetch(endpoint, {
      signal: this.signal,
      method: 'POST',
      redirect: 'error',
      headers: this.getRequestHeaders(),
      body: JSON.stringify(body),
    }).catch((error: Error) => {
      if (this.signal?.aborted) throw error;
      throw new ProviderRequestError(`${this.name} API error: not reachable`, 0);
    });
    if (res.ok) return res;
    const text = await res.text().catch(() => '');
    let parsed: unknown = text;
    try { parsed = JSON.parse(text); } catch { if (/^\s*</.test(text)) parsed = ''; } // an HTML error page says nothing useful
    const detail = redactCredential(errorDetail(parsed), this.apiKey);
    // Older servers refuse the option that asks for token counts: the answer matters more.
    if (body.stream_options && [400, 422].includes(res.status) && /stream_options|include_usage/i.test(detail)) {
      const { stream_options: _left, ...rest } = body;
      return this.post(rest);
    }
    throw new ProviderRequestError(`${this.name} API error (${res.status}): ${detail || 'request failed'}`, res.status, detail);
  }

  private failed(err: any): LLMResponse {
    if (this.throwErrors) {
      if (err instanceof ProviderRequestError) throw err;
      throw new Error(redactCredential(String(err?.message || 'API request failed'), this.apiKey));
    }
    return { text: `Error calling ${this.name} API; check credentials and the approved endpoint.` };
  }

  /** A whole answer in one piece, as sent without streaming. */
  private completeAnswer(raw: any): LLMResponse {
    const data = redactCredential(raw, this.apiKey);
    const message = data.choices?.[0]?.message;
    const toolCalls: ToolCall[] = (message?.tool_calls || []).map((tc: any) => {
      let args = {};
      try { args = JSON.parse(tc.function.arguments || '{}'); } catch { /* the tool says what is missing */ }
      return { id: tc.id, name: tc.function.name, arguments: redactCredential(args, this.apiKey) };
    });
    return {
      text: message?.content || message?.reasoning_content || '',
      toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
      usage: data.usage ? {
        promptTokens: data.usage.prompt_tokens,
        completionTokens: data.usage.completion_tokens,
        totalTokens: data.usage.total_tokens,
      } : undefined,
    };
  }

  async generate(messages: LLMMessage[], tools?: ToolDefinition[]): Promise<LLMResponse> {
    if (!this.apiKey && !this.allowUnauthenticated && !this.isLocal()) {
      return {
        text: `[${this.name}]: apiKey not set for ${this.model}. Please configure ${getEnvKeyName(this.providerId)}.`,
      };
    }

    try {
      return this.completeAnswer(await (await this.post(this.requestBody(messages, tools))).json());
    } catch (err: any) {
      return this.failed(err);
    }
  }

  async stream(
    messages: LLMMessage[],
    onChunk: (chunk: string) => void,
    tools?: ToolDefinition[]
  ): Promise<LLMResponse> {
    if (!this.apiKey && !this.allowUnauthenticated && !this.isLocal()) {
      const res: LLMResponse = {
        text: `[${this.name}]: apiKey not set for ${this.model}. Please configure ${getEnvKeyName(this.providerId)}.`,
      };
      onChunk(res.text);
      return res;
    }

    try {
      const res = await this.post({ ...this.requestBody(messages, tools), stream: true, stream_options: { include_usage: true } });
      // Some servers ignore "stream" and answer in one piece.
      if (/^application\/json/i.test(res.headers?.get?.('content-type') || '')) {
        const data: any = await res.json();
        if (data?.error) throw new ProviderRequestError(`${this.name} API error: ${redactCredential(errorDetail(data), this.apiKey)}`, res.status, redactCredential(errorDetail(data), this.apiKey));
        const answer = this.completeAnswer(data);
        if (answer.text) onChunk(answer.text);
        return answer;
      }

      let reasoning = '';
      let fullText = '';
      const toolCallsMap: Record<number, { id: string; name: string; arguments: string }> = {};
      let usage: LLMResponse['usage'];

      for await (const line of readSseLines(res)) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (payload === '[DONE]') break;

        let json: any;
        try { json = JSON.parse(payload); } catch { continue; } // ignore malformed SSE lines
        // A failure after the answer began (quota, overload) arrives in the stream itself.
        if (json?.error) {
          const detail = redactCredential(errorDetail(json), this.apiKey);
          throw new ProviderRequestError(`${this.name} API error: ${detail || 'request failed'}`, Number(json.error?.code) || res.status, detail);
        }
        const delta = json?.choices?.[0]?.delta;
        const content = delta?.content;
        if (typeof delta?.reasoning_content === 'string') reasoning += delta.reasoning_content;

        if (typeof content === 'string' && content.length > 0) {
          const clean = redactCredential(content, this.apiKey);
          fullText += clean;
          onChunk(clean);
        }

        if (Array.isArray(delta?.tool_calls)) {
          for (const tc of delta.tool_calls) {
            const idx = tc.index ?? 0;
            if (!toolCallsMap[idx]) {
              toolCallsMap[idx] = {
                id: tc.id || '',
                name: tc.function?.name || '',
                arguments: tc.function?.arguments || '',
              };
            } else {
              if (tc.id) toolCallsMap[idx].id += tc.id;
              if (tc.function?.name) toolCallsMap[idx].name += tc.function.name;
              if (tc.function?.arguments) toolCallsMap[idx].arguments += tc.function.arguments;
            }
          }
        }

        if (json?.usage) {
          usage = {
            promptTokens: json.usage.prompt_tokens,
            completionTokens: json.usage.completion_tokens,
            totalTokens: json.usage.total_tokens,
          };
        }
      }

      const toolCalls: ToolCall[] = [];
      for (const tc of Object.values(toolCallsMap)) {
        let args = {};
        try {
          args = redactCredential(JSON.parse(tc.arguments || '{}'), this.apiKey);
        } catch {
          args = {};
        }
        toolCalls.push({
          id: tc.id,
          name: tc.name,
          arguments: args,
        });
      }

      // Thinking is not the answer, unless the model sent nothing else.
      if (!fullText && !toolCalls.length && reasoning) {
        fullText = redactCredential(reasoning, this.apiKey);
        onChunk(fullText);
      }
      return {
        text: fullText,
        toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
        usage,
      };
    } catch (err: any) {
      return this.failed(err);
    }
  }
}
