import fs from 'node:fs';
import { ProviderRegistry } from '../providers/registry.js';
import { loadJsonConfig } from '../config/store.js';
import { fetchModelCatalog } from '../providers/catalog.js';
import { geminiCliInstalled, geminiSettingsPath } from './wire.js';
import { syncGeminiModel } from './gemini-settings.js';
import {
  collectFgcModels,
  syncModelDefinitions,
} from './model-definitions.js';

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
  console.log(`${gatewayUp ? '✓' : '✗'} gateway ${gatewayUp ? `listening :${port}` : `tidak jalan → jalankan 'fgcd' (atau langsung 'fgc gemini', start otomatis)`}`);

  if (gatewayUp) {
    const registry = new ProviderRegistry();
    let anyKey = false;
    for (const def of registry.listDefs()) {
      if (!registry.isEnabled(def.slug)) continue;
      if (!registry.hasKey(def.slug)) continue;
      anyKey = true;
      const rt = registry.runtime(def.slug);
      if (!rt) continue;
      const { models, error } = await fetchModelCatalog(rt);
      if (error) {
        console.log(`✗ ${def.label}: ${error}`);
      } else {
        console.log(`✓ ${def.label}: key valid, ${models.length} model`);
      }
    }
    if (!anyKey) {
      console.log('✗ Belum ada API key. Isi dari panel web: http://127.0.0.1:8317/ (Key → Apply)');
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

  if (config.defaultModel) {
    let modelSynced = false;
    try {
      const raw = JSON.parse(fs.readFileSync(geminiSettingsPath(), 'utf8'));
      modelSynced = raw?.model?.name === config.defaultModel;
    } catch {
      modelSynced = false;
    }
    if (!modelSynced) {
      const ok = syncGeminiModel(config.defaultModel);
      console.log(`${ok ? '✓' : '✗'} sinkronisasi model: model.name → ${config.defaultModel}${ok ? ' (baru ditulis)' : ' (gagal tulis settings)'}`);
    } else {
      console.log(`✓ sinkronisasi model: model.name = ${config.defaultModel}`);
    }
  } else {
    console.log('○ default model belum diatur — pilih di panel web (dropdown model → Apply)');
  }
  try {
    const registry = new ProviderRegistry();
    const defs = syncModelDefinitions(await collectFgcModels(registry));
    console.log(
      `${defs.count ? '✓' : '○'} dialog /model: ${defs.count} model FGC${defs.changed ? ' (baru ditulis — restart via fgc gemini)' : ''}`,
    );
  } catch (err) {
    console.log(`✗ dialog /model: sinkronisasi gagal — ${err instanceof Error ? err.message : String(err)}`);
  }
  console.log(`${geminiCliInstalled() ? '✓' : '✗'} Gemini CLI ${geminiCliInstalled() ? 'terpasang' : 'tidak ditemukan → fgc wire (auto-install)'}`);
  console.log('\nTip: jalankan chat selalu dengan `fgc gemini` agar env gateway selalu benar.');
}
