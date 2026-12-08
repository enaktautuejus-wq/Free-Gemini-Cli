import type { GatewayConfig, ProviderRuntime } from './types.js';
import type { ProviderRegistry } from './registry.js';

interface CatalogEntry {
  models: string[];
  fetchedAt: number;
  error?: string;
}

const TTL_MS = 5 * 60 * 1000;
const cache = new Map<string, CatalogEntry>();

function authHeaders(rt: ProviderRuntime): Record<string, string> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (rt.apiKey) headers['authorization'] = `Bearer ${rt.apiKey}`;
  return headers;
}

export async function fetchModelCatalog(
  rt: ProviderRuntime,
  force = false,
): Promise<{ models: string[]; error?: string }> {
  const cached = cache.get(rt.slug);
  if (!force && cached && Date.now() - cached.fetchedAt < TTL_MS) {
    return { models: cached.models, error: cached.error };
  }
  try {
    let models: string[] = [];
    if (rt.type === 'gemini-native') {
      const url = `${rt.baseUrl}/v1beta/models?pageSize=200`;
      const res = await fetch(url, {
        headers: { 'x-goog-api-key': rt.apiKey ?? '' },
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as {
        models?: Array<{ name?: string }>;
      };
      models = (json.models ?? [])
        .map((m) => (m.name ?? '').replace(/^models\//, ''))
        .filter(Boolean);
    } else {
      const res = await fetch(`${rt.baseUrl}/models`, {
        headers: authHeaders(rt),
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as { data?: Array<{ id?: string }> };
      models = (json.data ?? []).map((m) => m.id ?? '').filter(Boolean);
    }
    models.sort();
    cache.set(rt.slug, { models, fetchedAt: Date.now() });
    return { models };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    cache.set(rt.slug, { models: [], fetchedAt: Date.now(), error });
    return { models: [], error };
  }
}

export async function testProviderKey(
  rt: ProviderRuntime,
): Promise<{ ok: boolean; error?: string; models: number }> {
  const { models, error } = await fetchModelCatalog(rt, true);
  return { ok: !error, error, models: models.length };
}

export function invalidateCatalog(slug: string): void {
  cache.delete(slug);
}

export function hasCachedModels(slug: string): boolean {
  const cached = cache.get(slug);
  return Boolean(cached && cached.models.length > 0);
}

/** Cached catalog models for a provider, or null when nothing reliable is cached. */
export function cachedModels(slug: string): string[] | null {
  const cached = cache.get(slug);
  if (!cached || cached.error || !cached.models.length) return null;
  return cached.models;
}

export function fallbackChain(
  registry: ProviderRegistry,
  primary: { slug: string; model: string },
): Array<{ slug: string; model: string }> {
  const config: GatewayConfig = registry.getConfig();
  const chain: Array<{ slug: string; model: string }> = [primary];
  const seen = new Set([`${primary.slug}/${primary.model}`]);
  for (const entry of config.fallback ?? []) {
    const resolved = registry.resolveModel(entry);
    if (!resolved) continue;
    const rt = registry.runtime(resolved.slug);
    if (!rt || !rt.enabled || (rt.keyEnv && !rt.apiKey)) continue;
    const key = `${resolved.slug}/${resolved.model}`;
    if (seen.has(key)) continue;
    seen.add(key);
    chain.push(resolved);
  }
  return chain;
}
