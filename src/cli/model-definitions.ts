import fs from 'node:fs';
import path from 'node:path';
import { FGC_DIR } from '../config/store.js';
import { geminiSettingsPath } from './gemini-settings.js';
import { fetchModelCatalog } from '../providers/catalog.js';
import type { ProviderRegistry } from '../providers/registry.js';

export interface FgcModelEntry {
  id: string;
  providerSlug: string;
  providerLabel: string;
}

const MARKER_FILE = path.join(FGC_DIR, 'model-definitions.json');
const MAX_PER_PROVIDER = 100;

export async function collectFgcModels(
  registry: ProviderRegistry,
): Promise<FgcModelEntry[]> {
  const entries: FgcModelEntry[] = [];
  const seen = new Set<string>();
  for (const def of registry.listDefs()) {
    if (!registry.isEnabled(def.slug) || !registry.hasKey(def.slug)) continue;
    const rt = registry.runtime(def.slug);
    if (!rt) continue;
    let models = [...rt.models].sort();
    if (!models.length) {
      const { models: catalog, error } = await fetchModelCatalog(rt);
      if (error && !catalog.length) continue;
      models = [...catalog].sort();
    }
    for (const m of models.slice(0, MAX_PER_PROVIDER)) {
      const id = `${def.slug}/${m}`;
      if (seen.has(id)) continue;
      seen.add(id);
      entries.push({ id, providerSlug: def.slug, providerLabel: def.label });
    }
  }
  return entries;
}

function readMarker(): string[] {
  try {
    const raw = JSON.parse(fs.readFileSync(MARKER_FILE, 'utf8')) as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.filter((v): v is string => typeof v === 'string');
  } catch {
    return [];
  }
}

function writeMarker(ids: string[]): void {
  fs.mkdirSync(FGC_DIR, { recursive: true });
  fs.writeFileSync(MARKER_FILE, JSON.stringify(ids, null, 2) + '\n');
}

function definitionFor(entry: FgcModelEntry): Record<string, unknown> {
  const modelName = entry.id.slice(entry.providerSlug.length + 1);
  return {
    displayName: `${entry.providerLabel} · ${modelName}`,
    tier: 'custom',
    family: entry.providerSlug,
    isPreview: false,
    isVisible: true,
    features: { thinking: false, multimodalToolUse: true },
    dialogDescription: entry.providerLabel,
  };
}

export function syncModelDefinitions(
  models: FgcModelEntry[],
): { changed: boolean; count: number; file: string } {
  const file = geminiSettingsPath();
  try {
    let settings: Record<string, unknown> = {};
    try {
      settings = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<
        string,
        unknown
      >;
    } catch {
      settings = {};
    }
    const modelConfigs: Record<string, unknown> = {
      ...((settings['modelConfigs'] as Record<string, unknown>) ?? {}),
    };
    const defs: Record<string, Record<string, unknown>> = {
      ...((modelConfigs['modelDefinitions'] as Record<
        string,
        Record<string, unknown>
      >) ?? {}),
    };
    const keep = new Set(models.map((m) => m.id));
    for (const id of readMarker()) {
      if (!keep.has(id)) delete defs[id];
    }
    for (const m of models) defs[m.id] = definitionFor(m);
    const before = JSON.stringify(modelConfigs['modelDefinitions'] ?? {});
    const after = JSON.stringify(defs);
    const changed = before !== after;
    if (changed) {
      modelConfigs['modelDefinitions'] = defs;
      settings['modelConfigs'] = modelConfigs;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(settings, null, 2) + '\n');
      writeMarker([...keep].sort());
    }
    return { changed, count: keep.size, file };
  } catch {
    return { changed: false, count: 0, file };
  }
}
