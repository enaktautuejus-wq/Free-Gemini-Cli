import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ProviderRegistry } from '../providers/registry.js';
import { executeGemini, UpstreamError } from '../providers/call.js';
import { fetchModelCatalog, testProviderKey, invalidateCatalog, hasCachedModels } from '../providers/catalog.js';
import {
  saveJsonConfig,
  writeEnvValue,
  loadJsonConfig,
  removeEnvValue,
  envValueTail,
} from '../config/store.js';
import { syncGeminiModel } from '../cli/gemini-settings.js';
import { wireShellRc } from '../cli/wire.js';
import {
  collectFgcModels,
  syncModelDefinitions,
} from '../cli/model-definitions.js';
import type { GeminiRequest } from '../types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const PANEL_DIR = path.join(ROOT, 'panel');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
};

const MAX_BODY = 64 * 1024 * 1024;

async function syncModelDefinitionsSafely(
  registry: ProviderRegistry,
): Promise<number> {
  try {
    return syncModelDefinitions(await collectFgcModels(registry)).count;
  } catch {
    return 0;
  }
}

function readBody(req: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new UpstreamError(413, 'Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function json(res: http.ServerResponse, status: number, obj: unknown): void {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

function estimateTokens(req: GeminiRequest): number {
  let chars = 0;
  for (const c of req.contents ?? []) {
    for (const p of c.parts ?? []) {
      if (typeof p.text === 'string') chars += p.text.length;
    }
  }
  if (req.systemInstruction) {
    for (const p of req.systemInstruction.parts ?? []) {
      if (typeof p.text === 'string') chars += p.text.length;
    }
  }
  return Math.ceil(chars / 4) + 8;
}

function serveFile(
  res: http.ServerResponse,
  filePath: string,
): boolean {
  try {
    const data = fs.readFileSync(filePath);
    res.writeHead(200, {
      'content-type': MIME[path.extname(filePath)] ?? 'application/octet-stream',
      'cache-control': 'no-cache',
    });
    res.end(data);
    return true;
  } catch {
    return false;
  }
}

function sanitizeSlug(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '')
    .slice(0, 32);
}

export function createApp(registry: ProviderRegistry): http.Server {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const pathname = url.pathname;
    try {
      await route(req, res, pathname, url, registry);
    } catch (err) {
      const status =
        err instanceof UpstreamError ? err.status : 500;
      const message = err instanceof Error ? err.message : String(err);
      json(res, status, { error: { code: status, message, status: 'INTERNAL' } });
    }
  });
  server.keepAliveTimeout = 65000;
  return server;
}

async function route(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
  url: URL,
  registry: ProviderRegistry,
): Promise<void> {
  const method = req.method ?? 'GET';

  if (pathname === '/health' || pathname === '/v1/internal/health') {
    json(res, 200, { ok: true, product: 'FGC', version: '0.1.0' });
    return;
  }

  if (pathname.startsWith('/assets/')) {
    if (serveFile(res, path.join(ROOT, pathname))) return;
    res.writeHead(404).end();
    return;
  }
  if (pathname === '/' || pathname === '/panel') {
    if (serveFile(res, path.join(PANEL_DIR, 'index.html'))) return;
    res.writeHead(404).end();
    return;
  }
  if (pathname.startsWith('/panel/app.js') || pathname.startsWith('/panel/style.css')) {
    if (serveFile(res, path.join(PANEL_DIR, path.basename(pathname)))) return;
    res.writeHead(404).end();
    return;
  }

  // ---------- Panel API ----------
  if (pathname === '/panel/api/state' && method === 'GET') {
    const force = url.searchParams.get('refresh') === '1';
    const config = registry.getConfig();
    const providers = [];
    for (const def of registry.listDefs()) {
      const rt = registry.runtime(def.slug);
      if (!rt) continue;
      const needRefetch = registry.hasKey(def.slug) && !hasCachedModels(def.slug);
      const catalog = await fetchModelCatalog(rt, force || needRefetch);
      providers.push({
        slug: def.slug,
        label: def.label,
        type: def.type,
        baseUrl: def.baseUrl,
        color: def.color,
        builtIn: def.builtIn,
        enabled: rt.enabled,
        hasKey: registry.hasKey(def.slug),
        keyEnv: def.keyEnv,
        keyTail: def.keyEnv ? envValueTail(def.keyEnv) : '',
        models: catalog.models,
        error: catalog.error,
        configuredModels: rt.models,
      });
    }
    json(res, 200, {
      config: {
        port: config.port,
        defaultModel: config.defaultModel,
        fallback: config.fallback,
        providers: config.providers,
        custom: config.custom,
      },
      envFile: process.env.FGC_ENV_PATH ?? '~/.fgc/gateway.env',
      providers,
    });
    return;
  }

  if (pathname === '/panel/api/apply' && method === 'POST') {
    const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
    if (body.config && typeof body.config === 'object') {
      saveJsonConfig({ ...registry.getConfig(), ...body.config });
      registry.reload();
      const merged = loadJsonConfig();
      if (merged.defaultModel) {
        syncGeminiModel(merged.defaultModel);
        wireShellRc(merged.port ?? 8317, merged.defaultModel);
      }
    }
    let syncedModels = 0;
    try {
      syncedModels = await syncModelDefinitionsSafely(registry);
    } catch {
      syncedModels = 0;
    }
    json(res, 200, { ok: true, syncedModels });
    return;
  }

  if (pathname === '/panel/api/key' && method === 'POST') {
    const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
    const def = registry.get(String(body.slug ?? ''));
    if (!def) {
      json(res, 404, { error: { message: 'unknown provider' } });
      return;
    }
    const keyEnv = def.keyEnv ?? `FGC_CUSTOM_${def.slug.replace(/-/g, '_').toUpperCase()}_API_KEY`;
    const key = String(body.key ?? '');
    if (!key && !body.clear) {
      json(res, 400, { error: { message: 'API key kosong — isi dulu, atau pakai Hapus untuk menghapus' } });
      return;
    }
    if (body.clear) {
      removeEnvValue(keyEnv);
      invalidateCatalog(def.slug);
      await syncModelDefinitionsSafely(registry);
      json(res, 200, { ok: true, keyEnv, cleared: true });
      return;
    }
    writeEnvValue(keyEnv, key);
    invalidateCatalog(def.slug);
    const syncedModels = await syncModelDefinitionsSafely(registry);
    json(res, 200, { ok: true, keyEnv, tail: key.length <= 4 ? '****' : `••••${key.slice(-4)}`, syncedModels });
    return;
  }

  if (pathname === '/panel/api/provider' && method === 'POST') {
    const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
    const slug = sanitizeSlug(String(body.slug ?? ''));
    const baseUrl = String(body.baseUrl ?? '').trim();
    if (!slug || !/^https?:\/\//.test(baseUrl)) {
      json(res, 400, { error: { message: 'slug and valid baseUrl required' } });
      return;
    }
    const type: 'openai-compat' | 'gemini-native' =
      body.type === 'gemini-native' ? 'gemini-native' : 'openai-compat';
    const def = {
      slug,
      label: String(body.label || slug),
      type,
      baseUrl,
      keyEnv: `FGC_CUSTOM_${slug.replace(/-/g, '_').toUpperCase()}_API_KEY`,
      color: /^#[0-9a-fA-F]{6}$/.test(String(body.color)) ? String(body.color) : '#8b5cf6',
      builtIn: false,
      extraHeaders: body.extraHeaders ?? undefined,
    };
    registry.upsertCustom(def);
    saveJsonConfig(registry.getConfig());
    if (body.key) writeEnvValue(def.keyEnv, String(body.key));
    json(res, 200, { ok: true, slug });
    return;
  }

  const customMatch = pathname.match(/^\/panel\/api\/provider\/([a-z0-9-]+)$/);
  if (customMatch && method === 'DELETE') {
    const removed = registry.removeCustom(customMatch[1]);
    if (removed) saveJsonConfig(registry.getConfig());
    json(res, removed ? 200 : 404, { ok: removed });
    return;
  }

  const testMatch = pathname.match(/^\/panel\/api\/test\/([a-z0-9-]+)$/);
  if (testMatch && method === 'POST') {
    const rt = registry.runtime(testMatch[1]);
    if (!rt) {
      json(res, 404, { error: { message: 'unknown provider' } });
      return;
    }
    const result = await testProviderKey(rt);
    json(res, 200, result);
    return;
  }

  // ---------- Gemini-compatible protocol ----------
  if (pathname === '/v1beta/models' && method === 'GET') {
    const models = [];
    for (const def of registry.listDefs()) {
      const rt = registry.runtime(def.slug);
      if (!rt || !rt.enabled || !registry.hasKey(def.slug)) continue;
      const catalog = await fetchModelCatalog(rt);
      for (const model of catalog.models) {
        models.push({
          name: `models/${def.slug}/${model}`,
          displayName: `${def.label} · ${model}`,
          supportedGenerationMethods: ['generateContent', 'countTokens'],
        });
      }
    }
    json(res, 200, { models, nextPageToken: undefined });
    return;
  }

  const singleModel = pathname.match(/^\/v1beta\/models\/(.+)$/);
  if (singleModel && method === 'GET') {
    const name = decodeURIComponent(singleModel[1]);
    const resolved = registry.resolveModel(name);
    const def = resolved ? registry.get(resolved.slug) : registry.get(name);
    if (!def) {
      json(res, 404, { error: { code: 404, message: `Model not found: ${name}`, status: 'NOT_FOUND' } });
      return;
    }
    const label = resolved ? resolved.model : name;
    json(res, 200, {
      name: `models/${def.slug}/${label}`,
      displayName: `${def.label} · ${label}`,
      supportedGenerationMethods: ['generateContent', 'countTokens'],
    });
    return;
  }

  const genMatch = pathname.match(
    /^\/v1beta\/models\/(.+?):(generateContent|streamGenerateContent|countTokens)$/,
  );
  if (genMatch && method === 'POST') {
    const name = decodeURIComponent(genMatch[1]);
    const action = genMatch[2];
    const raw = (await readBody(req)).toString('utf8') || '{}';
    const geminiReq = JSON.parse(raw) as GeminiRequest;

    if (action === 'countTokens') {
      json(res, 200, { totalTokens: estimateTokens(geminiReq) });
      return;
    }

    const stream = action === 'streamGenerateContent';
    const outcome = await executeGemini(registry, name, geminiReq, stream);
    res.writeHead(outcome.result.status, {
      'content-type': outcome.result.contentType,
      'x-fgc-provider': outcome.usedProvider,
      'x-fgc-model': outcome.usedModel,
      'cache-control': 'no-cache',
    });
    if (typeof outcome.result.body === 'string') {
      res.end(outcome.result.body);
    } else {
      const reader = outcome.result.body.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          res.write(Buffer.from(value));
        }
      } finally {
        res.end();
      }
    }
    return;
  }

  json(res, 404, { error: { code: 404, message: `Not found: ${pathname}`, status: 'NOT_FOUND' } });
}
