import {
  geminiToOpenAI,
  openAIToGeminiResponse,
  StreamTranslator,
} from '../translate/gemini-openai.js';
import { parseSse, sseChunk } from '../translate/sse.js';
import type { GeminiRequest, GeminiResponse, OpenAIChunk } from '../types.js';
import type { ProviderRegistry } from './registry.js';
import type { ProviderRuntime } from './types.js';
import { fallbackChain, fetchModelCatalog, cachedModels } from './catalog.js';

export interface UpstreamResult {
  status: number;
  contentType: string;
  body: ReadableStream<Uint8Array> | string;
}

function headersFor(rt: ProviderRuntime): Record<string, string> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
  };
  if (rt.type === 'gemini-native') {
    if (rt.apiKey) headers['x-goog-api-key'] = rt.apiKey;
  } else if (rt.apiKey) {
    headers['authorization'] = `Bearer ${rt.apiKey}`;
  }
  const custom = rt as ProviderRuntime & { extraHeaders?: Record<string, string> };
  if (custom.extraHeaders) Object.assign(headers, custom.extraHeaders);
  return headers;
}

async function callUpstream(
  rt: ProviderRuntime,
  url: string,
  init: RequestInit,
): Promise<Response> {
  return fetch(url, {
    ...init,
    signal: AbortSignal.timeout(120000),
  });
}

async function runOpenAICompat(
  rt: ProviderRuntime,
  model: string,
  geminiReq: GeminiRequest,
  stream: boolean,
): Promise<UpstreamResult> {
  const openaiReq = geminiToOpenAI(geminiReq, model);
  openaiReq.stream = stream;
  const url = `${rt.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const res = await callUpstream(rt, url, {
    method: 'POST',
    headers: headersFor(rt),
    body: JSON.stringify(stream ? { ...openaiReq, stream_options: { include_usage: true } } : openaiReq),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new UpstreamError(res.status, truncateError(text, rt));
  }
  if (!stream) {
    const json = (await res.json()) as OpenAIChunk;
    const gemini = openAIToGeminiResponse(json, model);
    return { status: 200, contentType: 'application/json', body: JSON.stringify(gemini) };
  }
  if (!res.body) throw new UpstreamError(502, 'Empty upstream stream');
  const translator = new StreamTranslator(model);
  const transformed = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const event of parseSse(res.body as ReadableStream<Uint8Array>)) {
          if (event.data === '[DONE]') break;
          let chunk: OpenAIChunk;
          try {
            chunk = JSON.parse(event.data) as OpenAIChunk;
          } catch {
            continue;
          }
          for (const gemini of translator.push(chunk)) {
            controller.enqueue(sseChunk(gemini));
          }
        }
        for (const gemini of translator.end()) {
          controller.enqueue(sseChunk(gemini));
        }
      } finally {
        controller.close();
      }
    },
  });
  return { status: 200, contentType: 'text/event-stream', body: transformed };
}

async function runGeminiNative(
  rt: ProviderRuntime,
  model: string,
  geminiReq: GeminiRequest,
  stream: boolean,
): Promise<UpstreamResult> {
  const method = stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
  const url = `${rt.baseUrl}/v1beta/models/${encodeURIComponent(model)}:${method}`;
  const res = await callUpstream(rt, url, {
    method: 'POST',
    headers: headersFor(rt),
    body: JSON.stringify(geminiReq),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new UpstreamError(res.status, truncateError(text, rt));
  }
  if (!stream) {
    const json = (await res.json()) as GeminiResponse;
    return { status: 200, contentType: 'application/json', body: JSON.stringify(json) };
  }
  return {
    status: 200,
    contentType: 'text/event-stream',
    body: res.body as ReadableStream<Uint8Array>,
  };
}

export class UpstreamError extends Error {
  constructor(
    public status: number,
    public detail: string,
  ) {
    super(detail);
  }
}

function truncateError(text: string, rt: ProviderRuntime): string {
  let msg = text.slice(0, 400) || `upstream ${rt.slug} error`;
  msg = msg.replace(new RegExp(rt.apiKey ?? '\u0000', 'g'), '***');
  return msg;
}

export interface ExecutionOutcome {
  usedProvider: string;
  usedModel: string;
  result: UpstreamResult;
  failures: Array<{ slug: string; model: string; error: string }>;
}

/** A provider may serve a request only when enabled, keyed, and offering the model. */
function hopUsable(
  registry: ProviderRegistry,
  hop: { slug: string; model: string },
): boolean {
  const rt = registry.runtime(hop.slug);
  if (!rt || !rt.enabled) return false;
  if (rt.keyEnv && !rt.apiKey) return false;
  const models = rt.models.length ? rt.models : cachedModels(hop.slug);
  if (models && models.length && !models.includes(hop.model)) return false;
  return true;
}

async function autoPickModel(
  registry: ProviderRegistry,
): Promise<{ slug: string; model: string } | null> {
  for (const def of registry.listDefs()) {
    if (!registry.isEnabled(def.slug) || !registry.hasKey(def.slug)) continue;
    const rt = registry.runtime(def.slug);
    if (!rt) continue;
    if (rt.models.length) return { slug: def.slug, model: rt.models[0] };
    const { models, error } = await fetchModelCatalog(rt);
    if (!error && models.length) return { slug: def.slug, model: models[0] };
  }
  return null;
}

/** Execute a Gemini-format request, walking the fallback chain on failure. */
export async function executeGemini(
  registry: ProviderRegistry,
  modelName: string,
  geminiReq: GeminiRequest,
  stream: boolean,
): Promise<ExecutionOutcome> {
  let resolved = registry.resolveModel(modelName);
  if (resolved && !hopUsable(registry, resolved)) resolved = null;
  if (!resolved) {
    const def = registry.getConfig().defaultModel;
    const viaDefault = def ? registry.resolveModel(def) : null;
    if (viaDefault && hopUsable(registry, viaDefault)) resolved = viaDefault;
  }
  if (!resolved) resolved = await autoPickModel(registry);
  if (!resolved) {
    throw new UpstreamError(502, `Tidak ada provider aktif berkey untuk ${modelName} — cek panel web`);
  }
  const chain = fallbackChain(registry, resolved);
  const failures: Array<{ slug: string; model: string; error: string }> = [];

  for (const hop of chain) {
    const rt = registry.runtime(hop.slug);
    if (!rt || !rt.enabled) continue;
    if (rt.keyEnv && !rt.apiKey) continue;
    try {
      const result =
        rt.type === 'gemini-native'
          ? await runGeminiNative(rt, hop.model, geminiReq, stream)
          : await runOpenAICompat(rt, hop.model, geminiReq, stream);
      return { usedProvider: hop.slug, usedModel: hop.model, result, failures };
    } catch (err) {
      const message =
        err instanceof UpstreamError
          ? err.detail
          : err instanceof Error
            ? err.message
            : String(err);
      failures.push({ slug: hop.slug, model: hop.model, error: message });
    }
  }
  const detail = failures.length
    ? failures.map((f) => `${f.slug}/${f.model}: ${f.error}`).join(' | ')
    : 'No enabled provider with a valid key for this request';
  throw new UpstreamError(502, detail);
}
