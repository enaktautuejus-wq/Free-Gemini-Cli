import type {
  GeminiPart,
  GeminiRequest,
  GeminiResponse,
  OpenAIChunk,
  OpenAIMessage,
  OpenAIRequest,
  OpenAIToolCall,
} from '../types.js';

const MAX_ARGS_INLINE = 512 * 1024;

export class TranslateError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function textOf(parts: GeminiPart[]): string {
  return parts
    .filter((p) => typeof p.text === 'string')
    .map((p) => p.text)
    .join('\n');
}

function partHasVisual(p: GeminiPart): boolean {
  return Boolean(p.inlineData);
}

function geminiSchemaToOpenAI(schema: unknown): unknown {
  if (schema === null || typeof schema !== 'object') return schema;
  const obj = { ...(schema as Record<string, unknown>) };
  // OpenAI expects JSON Schema; strip Gemini-only keys.
  delete obj['format'];
  if (Array.isArray(obj['required'])) {
    obj['required'] = obj['required'];
  }
  if (obj['properties'] && typeof obj['properties'] === 'object') {
    const props: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj['properties'] as Record<string, unknown>)) {
      props[k] = geminiSchemaToOpenAI(v);
    }
    obj['properties'] = props;
  }
  if (Array.isArray(obj['enum']) && obj['type'] === 'STRING') obj['type'] = 'string';
  for (const [key, val] of Object.entries(obj)) {
    if (typeof val === 'string') {
      if (key === 'type') obj[key] = val.toLowerCase();
    }
  }
  if (Array.isArray(obj['items'])) {
    obj['items'] = geminiSchemaToOpenAI(obj['items'][0]);
  } else if (obj['items'] && typeof obj['items'] === 'object') {
    obj['items'] = geminiSchemaToOpenAI(obj['items']);
  }
  if (obj['anyOf'] && Array.isArray(obj['anyOf'])) {
    obj['anyOf'] = (obj['anyOf'] as unknown[]).map((v) => geminiSchemaToOpenAI(v));
  }
  return obj;
}

/** Convert a Gemini generateContent request into an OpenAI chat.completions request. */
export function geminiToOpenAI(req: GeminiRequest, model: string): OpenAIRequest {
  const messages: OpenAIMessage[] = [];

  if (req.systemInstruction) {
    const text = textOf(req.systemInstruction.parts ?? []);
    if (text) messages.push({ role: 'system', content: text });
  }

  let callCounter = 0;
  const idByName = new Map<string, string>();

  for (const content of req.contents ?? []) {
    const role = content.role === 'model' ? 'assistant' : 'user';
    const parts = content.parts ?? [];

    const hasVisual = parts.some(partHasVisual);
    const hasCalls = parts.some((p) => p.functionCall);
    const hasResponses = parts.some((p) => p.functionResponse);
    const text = textOf(parts);

    if (hasResponses) {
      for (const p of parts) {
        if (!p.functionResponse) continue;
        const name = p.functionResponse.name;
        const id = idByName.get(name) ?? `call_${name}`;
        messages.push({
          role: 'tool',
          tool_call_id: id,
          content: JSON.stringify(p.functionResponse.response ?? {}),
        });
      }
      continue;
    }

    if (hasCalls) {
      const toolCalls: OpenAIToolCall[] = [];
      for (const p of parts) {
        if (!p.functionCall) continue;
        const id = `call_${p.functionCall.name}_${callCounter++}`;
        idByName.set(p.functionCall.name, id);
        toolCalls.push({
          id,
          type: 'function',
          function: {
            name: p.functionCall.name,
            arguments: JSON.stringify(p.functionCall.args ?? {}),
          },
        });
      }
      messages.push({
        role: 'assistant',
        content: text || null,
        tool_calls: toolCalls,
      });
      continue;
    }

    if (hasVisual) {
      const contentArr: Array<Record<string, unknown>> = [];
      if (text) contentArr.push({ type: 'text', text });
      for (const p of parts) {
        if (p.inlineData) {
          contentArr.push({
            type: 'image_url',
            image_url: {
              url: `data:${p.inlineData.mimeType};base64,${p.inlineData.data}`,
            },
          });
        }
      }
      messages.push({ role, content: contentArr });
      continue;
    }

    messages.push({ role, content: text });
  }

  const out: OpenAIRequest = { model, messages };

  if (req.tools?.length) {
    const tools = req.tools
      .map((t) => t.functionDeclarations)
      .filter(Boolean)
      .flat() as Array<Record<string, unknown>>;
    if (tools.length) {
      out.tools = tools.map((decl) => ({
        type: 'function',
        function: {
          name: decl['name'],
          description: decl['description'] ?? '',
          parameters: decl['parameters']
            ? geminiSchemaToOpenAI(decl['parameters'])
            : { type: 'object', properties: {} },
        },
      }));
    }
  }

  const gc = req.generationConfig ?? {};
  if (typeof gc.temperature === 'number') out.temperature = gc.temperature;
  if (typeof gc.topP === 'number') out.top_p = gc.topP;
  if (typeof gc.maxOutputTokens === 'number') out.max_tokens = gc.maxOutputTokens;
  if (gc.stopSequences?.length) out.stop = gc.stopSequences;

  return out;
}

function finishFromOpenAI(reason: string | null | undefined): string {
  switch (reason) {
    case 'length':
      return 'MAX_TOKENS';
    case 'content_filter':
      return 'SAFETY';
    case 'tool_calls':
    case 'function_call':
    case 'stop':
    default:
      return 'STOP';
  }
}

/** Convert a full OpenAI completion into a Gemini generateContent response. */
export function openAIToGeminiResponse(
  chunk: OpenAIChunk,
  modelVersion: string,
): GeminiResponse {
  const choice = chunk.choices?.[0];
  const parts: GeminiPart[] = [];
  const delta = choice?.delta ?? choice?.message;

  if (delta?.tool_calls?.length) {
    for (const tc of delta.tool_calls) {
      if (!tc.function?.name) continue;
      let args: Record<string, unknown> = {};
      try {
        args = tc.function.arguments
          ? (JSON.parse(tc.function.arguments) as Record<string, unknown>)
          : {};
      } catch {
        args = {};
      }
      parts.push({ functionCall: { name: tc.function.name, args } });
    }
  } else if (typeof delta?.content === 'string' && delta.content.length > 0) {
    parts.push({ text: delta.content });
  }

  const response: GeminiResponse = {
    candidates: [
      {
        content: { parts, role: 'model' },
        finishReason: finishFromOpenAI(choice?.finish_reason),
        index: 0,
      },
    ],
    modelVersion,
  };
  if (chunk.usage) {
    response.usageMetadata = {
      promptTokenCount: chunk.usage.prompt_tokens,
      candidatesTokenCount: chunk.usage.completion_tokens,
      totalTokenCount: chunk.usage.total_tokens,
    };
  }
  return response;
}

interface PendingToolCall {
  id?: string;
  name: string;
  args: string;
}

/**
 * Incremental OpenAI-SSE -> Gemini-SSE translator.
 * Feed each parsed OpenAI chunk; returns zero or more Gemini response objects.
 */
export class StreamTranslator {
  private pending = new Map<number, PendingToolCall>();
  private emittedToolParts = new Set<number>();
  private sentFinish = false;

  constructor(private modelVersion: string) {}

  push(chunk: OpenAIChunk): GeminiResponse[] {
    const out: GeminiResponse[] = [];
    const choice = chunk.choices?.[0];
    const delta = choice?.delta;

    if (delta?.tool_calls?.length) {
      for (const tc of delta.tool_calls) {
        const idx = tc.index ?? 0;
        let pending = this.pending.get(idx);
        if (!pending) {
          pending = { name: '', args: '' };
          this.pending.set(idx, pending);
        }
        if (tc.function?.name) pending.name += tc.function.name;
        if (tc.function?.arguments) pending.args += tc.function.arguments;
        // Stream arguments once they grow large; otherwise wait for completeness.
        if (pending.args.length > MAX_ARGS_INLINE) {
          out.push(this.toolPartChunk(idx));
        }
      }
    }

    const text = typeof delta?.content === 'string' ? delta.content : '';
    if (text) {
      out.push({
        candidates: [
          { content: { parts: [{ text }], role: 'model' }, index: 0 },
        ],
        modelVersion: this.modelVersion,
      });
    }

    if (choice?.finish_reason) {
      out.push(...this.flushTools());
      out.push({
        candidates: [
          {
            content: { parts: [], role: 'model' },
            finishReason: finishFromOpenAI(choice.finish_reason),
            index: 0,
          },
        ],
        usageMetadata: chunk.usage
          ? {
              promptTokenCount: chunk.usage.prompt_tokens,
              candidatesTokenCount: chunk.usage.completion_tokens,
              totalTokenCount: chunk.usage.total_tokens,
            }
          : undefined,
        modelVersion: this.modelVersion,
      });
      this.sentFinish = true;
    } else if (chunk.usage) {
      out[out.length - 1] = out[out.length - 1] ?? {};
      const last = out[out.length - 1];
      last.usageMetadata = {
        promptTokenCount: chunk.usage.prompt_tokens,
        candidatesTokenCount: chunk.usage.completion_tokens,
        totalTokenCount: chunk.usage.total_tokens,
      };
    }
    return out;
  }

  /** Emit any remaining tool-call parts (provider closed without finish_reason). */
  end(): GeminiResponse[] {
    if (this.sentFinish) return [];
    const out = this.flushTools();
    out.push({
      candidates: [
        {
          content: { parts: [], role: 'model' },
          finishReason: 'STOP',
          index: 0,
        },
      ],
      modelVersion: this.modelVersion,
    });
    return out;
  }

  private toolPartChunk(idx: number): GeminiResponse {
    const pending = this.pending.get(idx);
    let args: Record<string, unknown> = {};
    try {
      args = pending?.args ? (JSON.parse(pending.args) as Record<string, unknown>) : {};
    } catch {
      args = {};
    }
    return {
      candidates: [
        {
          content: {
            parts: [{ functionCall: { name: pending?.name ?? '', args } }],
            role: 'model',
          },
          index: 0,
        },
      ],
      modelVersion: this.modelVersion,
    };
  }

  private flushTools(): GeminiResponse[] {
    const out: GeminiResponse[] = [];
    for (const idx of [...this.pending.keys()].sort((a, b) => a - b)) {
      if (this.emittedToolParts.has(idx)) continue;
      this.emittedToolParts.add(idx);
      out.push(this.toolPartChunk(idx));
    }
    return out;
  }
}
