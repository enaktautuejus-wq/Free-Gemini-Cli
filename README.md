# FGC — Free Gemini CLI

Gateway lokal multi-provider untuk **Gemini CLI**, dirancang untuk **Termux** (Android aarch64) dan Linux.

Bukan `Gemini CLI → Gemini API`, melainkan:

```
Gemini CLI (tanpa login Google)
   │  GOOGLE_GEMINI_BASE_URL=http://127.0.0.1:8317
   ▼
FGC gateway (server lokal, protokol Gemini-native)
   │  translasi Gemini ⇄ OpenAI-compatible + fallback chain
   ▼
Groq · Cerebras · DeepSeek · Mistral · NVIDIA NIM · Hugging Face ·
OpenRouter · OpenCode Zen · Gemini (passthrough) · Ollama/llama.cpp (lokal) · provider custom
```

## Setup (Termux, 4 langkah)

**Installer (URL aktif saat ini):**

```bash
curl -fsSL https://raw.githubusercontent.com/enaktautuejus-wq/Free-Gemini-Cli/vibe/free-gemini-cli-25209f/install-termux.sh | bash
```

> Setelah PR ini di-merge ke `main`, URL `.../Free-Gemini-Cli/main/install-termux.sh` yang pendek bisa dipakai.

**Atau manual:**

```bash
pkg install nodejs-lts git ripgrep
git clone -b vibe/free-gemini-cli-25209f https://github.com/enaktautuejus-wq/Free-Gemini-Cli ~/FGC && cd ~/FGC
npm install && npm run build && npm link
```

```bash
fgcd &         # 1. gateway di 127.0.0.1:8317
# 2. buka panel http://127.0.0.1:8317/ → isi API key provider,
#    pilih default model (dropdown + search) → Apply
fgc wire       # 3. suntikkan ke Gemini CLI (auto-install bila belum ada;
#               auth=gemini-api-key → login Google dilewati)
fgc gemini     # 4. chat — env & model selalu tersinkron dari panel
```

> **Panel web = sumber kebenaran model.** Gateway memaksa semua request dengan nama model
> telanjang (mis. `gemini-2.5-pro` bawaan CLI) atau tak dikenal ke **default model yang dipilih
> di panel** — berlaku langsung ke chat yang sedang berjalan, tanpa restart. Tanpa default model,
> gateway otomatis memakai provider berkey pertama yang aktif. Dialog `/model` di CLI
> (Auto/Manual) tetap ada karena UI Google, tetapi tidak perlu disentuh; model FGC juga tampil
> di sana via `modelConfigs.modelDefinitions` (sinkron ulang manual: `fgc sync-models`).

## Perintah

| Perintah | Fungsi |
|---|---|
| `fgc gemini` | **Chat**: start gateway otomatis + env benar + model tersinkron, lalu exec `gemini` |
| `fgcd [--port N]` | Jalankan gateway (foreground) |
| `fgc wire` | Tulis `~/.gemini/settings.json` + env shell, auto-install Gemini CLI |
| `fgc doctor` | Diagnosa gateway, key per provider, status wire |
| `fgc models` | Daftar model gabungan semua provider |
| `fgc sync-models` | Tulis ulang model FGC ke dialog `/model` Gemini CLI |
| `fgc chat` | REPL fallback tanpa Gemini CLI (pakai gateway langsung) |

Kelola API key, model, dan custom provider sepenuhnya dari **panel web** `http://127.0.0.1:8317/` — tanpa wizard CLI.

## Endpoint gateway (protokol Gemini-native)

- `GET /v1beta/models` — agregasi model semua provider, namespaced `provider/model`
- `POST /v1beta/models/{provider/model}:generateContent`
- `POST /v1beta/models/{provider/model}:streamGenerateContent?alt=sse`
- `POST /v1beta/models/{model}:countTokens` — estimasi lokal
- `GET /health` · panel web di `/`

## Config

- `~/.fgc/gateway.env` — API key per provider (`GROQ_API_KEY=...`, dst), hot-reload tanpa restart
- `~/.fgc/gateway.json` — `port`, `defaultModel` (`groq/llama-3.3-70b`), `fallback` chain, enable/disable provider, daftar provider custom

Provider custom (tipe `openai-compat` / `gemini-native`, base URL + key bebas) bisa ditambahkan dari panel web maupun `gateway.json`.

## Performa

- Streaming passthrough per-chunk (tanpa buffering respons penuh)
- Keep-alive pool koneksi upstream per provider
- Katalog model di-cache (TTL 5 menit, invalidate saat Apply)
- Provider `gemini` melewati gateway tanpa translasi (byte-for-byte)

## Kenapa tanpa fork Gemini CLI

Gemini CLI ≥ 0.64.0 membaca `GOOGLE_GEMINI_BASE_URL` (HTTP diizinkan khusus localhost) dan
`security.auth.selectedType: "gemini-api-key"` di `~/.gemini/settings.json` — dua mekanisme resmi
ini cukup untuk mengarahkan seluruh trafik ke FGC dan melewati login Google.

## Development

```bash
npm install
npm test          # translasi protokol (Gemini ⇄ OpenAI, SSE, env)
npm run build
node dist/server/index.js
```

Struktur: `src/server` (HTTP + routing), `src/providers` (registry, katalog, eksekusi upstream),
`src/translate` (Gemini ⇄ OpenAI + SSE), `src/cli` (fgc), `panel/` (Server Control web, vanilla JS),
`assets/providers/` (logo SVG, di-vendor lokal — bukan CDN/emoji).

## Catatan keamanan

- Gateway hanya listen di `127.0.0.1` — tidak diekspos ke jaringan
- `gateway.env` disimpan dengan mode `0600`
- Pesan error upstream difilter agar API key tidak pernah bocor ke log/response
