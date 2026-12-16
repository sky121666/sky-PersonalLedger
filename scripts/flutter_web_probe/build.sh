#!/usr/bin/env bash
# Disposable local builds for run.mjs. Never publish the auto-start test targets.
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p output/design-review
out=$(mktemp -d "$PWD/output/design-review/flutter-web-XXXXXX")
echo "Probe output $out"
build_flutter() {
  local variant=$1
  mkdir -p "$out/$variant/web"
  cp -R mobile/{assets,lib,pubspec.yaml,pubspec.lock} "$out/$variant/"
  (
    cd "$out/$variant"
    printf '%s\n' '<!doctype html><html lang="zh-CN"><head><base href="/"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>个人记账 · Flutter Web 验证</title></head><body><script src="flutter_bootstrap.js" async></script></body></html>' > web/index.html
    local flags=(--release --no-pub --pwa-strategy=none --no-web-resources-cdn)
    if [[ "$variant" == wasm ]]; then
      # The pinned Web plugin 1.x uses dart:html. Experiment ONLY in the disposable copy.
      node -e 'const fs = require("node:fs"); const path = "pubspec.yaml";
        const yaml = fs.readFileSync(path, "utf8");
        if (!yaml.includes("flutter_secure_storage: ^9.2.2")) throw Error("Review dependency version");
        fs.writeFileSync(path, yaml.replace("flutter_secure_storage: ^9.2.2", "flutter_secure_storage: 10.0.0"))'
      flutter pub get --offline
      flags+=(--wasm)
    else
      flutter pub get --offline --enforce-lockfile
    fi
    flutter build web "${flags[@]}" \
      --dart-define=LEDGER_E2E_SERVER_URL=https://ledger-probe.invalid \
      --dart-define=LEDGER_E2E_AUTO_AUTH=true --dart-define=LEDGER_E2E_PASSWORD="$(node -p 'crypto.randomUUID()')"
  )
}

(cd web && pnpm exec vite build --outDir "$out/vue" --logLevel warn)
build_flutter flutter
build_flutter wasm
echo "Probe output $out"
