import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function geminiSettingsPath(): string {
  return path.join(os.homedir(), '.gemini', 'settings.json');
}

export function syncGeminiModel(model: string): boolean {
  const file = geminiSettingsPath();
  try {
    let settings: Record<string, unknown> = {};
    try {
      settings = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      return false;
    }
    const current = (settings['model'] as Record<string, unknown>) ?? {};
    if (current['name'] === model) return false;
    settings['model'] = { ...current, name: model };
    fs.writeFileSync(file, JSON.stringify(settings, null, 2) + '\n');
    return true;
  } catch {
    return false;
  }
}
