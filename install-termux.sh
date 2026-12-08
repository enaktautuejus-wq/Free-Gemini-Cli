#!/data/data/com.termux/files/usr/bin/bash
# FGC (Free Gemini CLI) installer untuk Termux
set -euo pipefail

echo "== FGC installer (Termux) =="

command -v pkg >/dev/null 2>&1 || {
  echo "Skrip ini untuk Termux. Di Linux/macOS: pastikan node >= 20 lalu 'npm install && npm run build'."
  exit 1
}

pkg update -y
pkg install -y nodejs-lts git ripgrep

command -v node >/dev/null 2>&1 || { echo "node gagal terpasang"; exit 1; }

REPO_DIR="${FGC_DIR:-$HOME/FGC}"
if [ ! -d "$REPO_DIR/.git" ]; then
  git clone https://github.com/enaktautuejus-wq/Free-Gemini-Cli "$REPO_DIR"
fi
cd "$REPO_DIR"

npm install --no-audit --no-fund
npm run build
npm link

echo
echo "FGC terpasang. Langkah selanjutnya:"
echo "  1) fgc setup    # isi API key provider"
echo "  2) fgcd         # jalankan gateway (127.0.0.1:8317)"
echo "  3) fgc wire     # suntikkan ke Gemini CLI (auto-install bila belum ada)"
echo "  4) gemini       # mulai chat"
echo
echo "Panel: http://127.0.0.1:8317/"
