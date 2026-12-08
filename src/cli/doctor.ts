import { ProviderRegistry } from '../providers/registry.js';
import { loadJsonConfig } from '../config/store.js';
import { fetchModelCatalog } from '../providers/catalog.js';
import { geminiCliInstalled, geminiSettingsPath } from './wire.js';
import fs from 'node:fs';

const GATEWAY = 'http://127.0.0.1:8317';

export async function runDoctor(): Promise<void> {
  const config = loadJsonConfig();
  const port = config.port ?? 8317;
  let gatewayUp = false;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`, {
      signal: AbortSignal.timeout(3000),
    });
    gatewayUp = res.ok;
  } catch {
    gatewayUp = false;
  }
  console.log(`${gatewayUp ? '✓' : '✗'} gateway ${gatewayUp ? `listening :${port}` : `tidak jalan → jalankan 'fgcd'`}`);

  if (gatewayUp) {
    const registry = new ProviderRegistry();
    for (const def of registry.listDefs()) {
      if (!registry.isEnabled(def.slug)) continue;
      if (!registry.hasKey(def.slug)) {
        console.log(`○ ${def.label}: belum ada key${def.keyEnv ? ` (${def.keyEnv})` : ' (lokal)'}`);
        continue;
      }
      const rt = registry.runtime(def.slug);
      if (!rt) continue;
      const { models, error } = await fetchModelCatalog(rt);
      if (error) {
        console.log(`✗ ${def.label}: ${error}`);
      } else {
        console.log(`✓ ${def.label}: key valid, ${models.length} model`);
      }
    }
  }

  let wired = false;
  try {
    const raw = fs.readFileSync(geminiSettingsPath(), 'utf8');
    wired = raw.includes('gemini-api-key');
  } catch {
    wired = false;
  }
  console.log(`${wired ? '✓' : '✗'} wire: ~/.gemini/settings.json ${wired ? 'auth=gemini-api-key' : 'belum di-wire → fgc wire'}`);
  console.log(`${geminiCliInstalled() ? '✓' : '✗'} Gemini CLI ${geminiCliInstalled() ? 'terpasang' : 'tidak ditemukan → fgc wire (auto-install)'}`);

  if (config.defaultModel) {
    console.log(`✓ default model: ${config.defaultModel}`);
  } else {
    console.log('○ default model belum diatur (jalankan fgc setup)');
  }
  if (config.fallback?.length) {
    console.log(`✓ fallback chain: ${config.fallback.join(' → ')}`);
  }
}
