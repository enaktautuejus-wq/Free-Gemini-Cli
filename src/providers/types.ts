export type ProviderType = 'openai-compat' | 'gemini-native';

export interface ProviderDef {
  slug: string;
  label: string;
  type: ProviderType;
  baseUrl: string;
  keyEnv: string | null;
  color: string;
  builtIn: boolean;
}

export interface ProviderRuntime extends ProviderDef {
  apiKey: string | null;
  enabled: boolean;
  models: string[];
}

export interface CustomProviderDef extends ProviderDef {
  extraHeaders?: Record<string, string>;
}

export interface GatewayConfig {
  port: number;
  defaultModel: string;
  fallback: string[];
  providers: Record<string, { enabled?: boolean; models?: string[] }>;
  custom: CustomProviderDef[];
}

export interface ProviderCatalog {
  slug: string;
  label: string;
  type: ProviderType;
  baseUrl: string;
  color: string;
  builtIn: boolean;
  enabled: boolean;
  hasKey: boolean;
  models: string[];
  error?: string;
  fetchedAt?: number;
}
