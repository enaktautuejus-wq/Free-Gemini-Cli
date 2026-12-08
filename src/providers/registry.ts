import { BUILTIN_PROVIDERS } from './builtin.js';
import { loadJsonConfig, loadEnv, readEnvValue } from '../config/store.js';
import type {
  CustomProviderDef,
  GatewayConfig,
  ProviderDef,
  ProviderRuntime,
} from './types.js';

export class ProviderRegistry {
  private config: GatewayConfig;
  private defs = new Map<string, ProviderDef>();

  constructor(config?: GatewayConfig) {
    this.config = config ?? loadJsonConfig();
    this.reloadDefs();
  }

  reload(): void {
    this.config = loadJsonConfig();
    this.reloadDefs();
  }

  getConfig(): GatewayConfig {
    return this.config;
  }

  private reloadDefs(): void {
    this.defs.clear();
    for (const p of BUILTIN_PROVIDERS) this.defs.set(p.slug, { ...p });
    for (const c of this.config.custom ?? []) {
      this.defs.set(c.slug, {
        slug: c.slug,
        label: c.label,
        type: c.type,
        baseUrl: c.baseUrl,
        keyEnv: c.keyEnv,
        color: c.color,
        builtIn: false,
      });
    }
  }

  upsertCustom(def: CustomProviderDef): void {
    const rest = this.config.custom.filter((c) => c.slug !== def.slug);
    rest.push(def);
    this.config.custom = rest;
    this.reloadDefs();
  }

  removeCustom(slug: string): boolean {
    const before = this.config.custom.length;
    this.config.custom = this.config.custom.filter((c) => c.slug !== slug);
    if (this.config.custom.length !== before) {
      this.reloadDefs();
      return true;
    }
    return false;
  }

  get(slug: string): ProviderDef | undefined {
    return this.defs.get(slug);
  }

  listDefs(): ProviderDef[] {
    return [...this.defs.values()];
  }

  isEnabled(slug: string): boolean {
    const cfg = this.config.providers[slug];
    return cfg ? cfg.enabled !== false : true;
  }

  runtime(slug: string): ProviderRuntime | null {
    const def = this.defs.get(slug);
    if (!def) return null;
    const cfg = this.config.providers[slug] ?? {};
    const apiKey = def.keyEnv ? readEnvValue(def.keyEnv) : null;
    return {
      ...def,
      apiKey,
      enabled: this.isEnabled(slug),
      models: cfg.models ?? [],
    };
  }

  listRuntime(): ProviderRuntime[] {
    return this.listDefs().map((d) => this.runtime(d.slug) as ProviderRuntime);
  }

  hasKey(slug: string): boolean {
    const def = this.defs.get(slug);
    if (!def) return false;
    if (!def.keyEnv) return true;
    const env = loadEnv();
    return Boolean(env[def.keyEnv] || process.env[def.keyEnv]);
  }

  /** Parse a gateway model name like "groq/llama-3.3-70b" or "models/groq/llama-3.3-70b".
   * Bare names (e.g. "gemini-2.5-pro") and unknown providers fall back to the
   * panel-selected defaultModel so the web panel stays the source of truth. */
  resolveModel(name: string): { slug: string; model: string } | null {
    let raw = name.replace(/^models\//, '');
    const idx = raw.indexOf('/');
    if (idx === -1) {
      const def = this.config.defaultModel;
      if (!def || def === name) return null;
      return this.resolveModel(def);
    }
    const slug = raw.slice(0, idx);
    const model = raw.slice(idx + 1);
    if (!this.defs.has(slug)) {
      const def = this.config.defaultModel;
      if (!def || def === name) return null;
      return this.resolveModel(def);
    }
    return { slug, model };
  }

  defaultModel(): { slug: string; model: string } | null {
    if (!this.config.defaultModel) return null;
    return this.resolveModel(this.config.defaultModel);
  }
}
