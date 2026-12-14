#!/usr/bin/env bash
# Safe Mr.Park (mrpark.online) production deploy.
# Prefer GitHub-source redeploy. CLI snapshot upload is last resort and MUST
# come from this repo's server/ tree (never a random agent /tmp snapshot).
set -euo pipefail
cd "$(dirname "$0")/.."

PROJECT_ID="2488c038-0b92-4f59-b406-dc79a7f0386a"
ENVIRONMENT_ID="1a7b2964-9c89-4e35-98fa-d3a1c5df5ec6"
SERVICE_ID="6df79d56-a79e-4056-8a22-c7f566d158b1"
SERVICE="mrpark-class-api"
RAILWAY="npx @railway/cli"

echo "=== Preflight: assert-fresh-deploy ==="
node scripts/assert-fresh-deploy.js

deploy_via_graphql() {
  local token="$1"
  local label="$2"
  # Never use latestCommit:true — that tracks GitHub default branch (main),
  # which often lags the CER/guard build still living on a cursor/* branch.
  local sha
  sha="$(git rev-parse HEAD)"
  echo "=== Auth: $label (GraphQL serviceInstanceDeploy commitSha=$sha) ==="
  local resp
  resp=$(curl -sS -X POST https://backboard.railway.com/graphql/v2 \
    -H "Content-Type: application/json" \
    -H "Authorization: Bearer ${token}" \
    -d "{\"query\":\"mutation { serviceInstanceDeploy(serviceId: \\\"${SERVICE_ID}\\\", environmentId: \\\"${ENVIRONMENT_ID}\\\", commitSha: \\\"${sha}\\\") }\"}")
  if echo "$resp" | grep -q '"serviceInstanceDeploy": *true'; then
    echo "  Triggered deploy of mrpark-class-api from GitHub commit ${sha}."
    return 0
  fi
  echo "GraphQL GitHub-source deploy failed (need Railway GitHub App / pushed commit):"
  echo "$resp"
  return 1
}

if [[ "${1:-}" == "--snapshot" ]]; then
  echo "=== Snapshot deploy from monorepo root (rootDirectory=server) ==="
  echo "WARNING: Only use when GitHub deploy is unavailable. Upload MUST include server/."
  ROOT="$(cd .. && pwd)"
  if [[ ! -f "$ROOT/server/scripts/assert-fresh-deploy.js" ]]; then
    echo "Expected $ROOT/server/scripts/assert-fresh-deploy.js — refuse flat upload."
    exit 1
  fi
  # Mint short-lived project token for CLI up (workspace tokens cannot railway up).
  if [[ -z "${RAILWAY_API_TOKEN:-}" ]]; then
    echo "Need RAILWAY_API_TOKEN to mint a project token for snapshot upload."
    exit 1
  fi
  PT=$(python3 - <<'PY'
import json,os,urllib.request
api=os.environ["RAILWAY_API_TOKEN"]
body=json.dumps({"query":"mutation($input:ProjectTokenCreateInput!){ projectTokenCreate(input:$input) }","variables":{"input":{
  "projectId":"2488c038-0b92-4f59-b406-dc79a7f0386a",
  "environmentId":"1a7b2964-9c89-4e35-98fa-d3a1c5df5ec6",
  "name":f"mrpark-deploy-{os.getpid()}"
}}}).encode()
req=urllib.request.Request("https://backboard.railway.com/graphql/v2", data=body, headers={
  "Authorization":f"Bearer {api}","Content-Type":"application/json","User-Agent":"cursor-agent"})
with urllib.request.urlopen(req, timeout=60) as r:
  data=json.loads(r.read().decode())
tok=(data.get("data") or {}).get("projectTokenCreate")
if not tok: raise SystemExit(json.dumps(data)[:500])
print(tok)
PY
)
  env -u RAILWAY_API_TOKEN RAILWAY_TOKEN="$PT" \
    $RAILWAY up -d -y -p "$PROJECT_ID" -e production -s "$SERVICE" "$ROOT"
  echo "=== Done snapshot up. Verify: curl -s https://mrpark.online/api/health | jq .portalBuild ==="
  exit 0
fi

if [[ -n "${RAILWAY_API_TOKEN:-}" ]]; then
  if deploy_via_graphql "$RAILWAY_API_TOKEN" "RAILWAY_API_TOKEN"; then
    echo "=== Done. Verify: curl -s https://mrpark.online/api/health | jq .portalBuild ==="
    exit 0
  fi
  echo "Falling back is intentionally NOT automatic."
  echo "Connect GitHub (rootDirectory=server) in Railway, or re-run with: bash scripts/deploy-production.sh --snapshot"
  exit 1
fi

if $RAILWAY whoami >/dev/null 2>&1; then
  echo "=== Auth: CLI login session ==="
  $RAILWAY link -p "$PROJECT_ID" -e production -s "$SERVICE" >/dev/null 2>&1 || true
  echo "=== Redeploy from source ==="
  $RAILWAY redeploy --from-source -y --service "$SERVICE"
  echo "=== Done. Verify: curl -s https://mrpark.online/api/health | jq .portalBuild ==="
  exit 0
fi

echo "No Railway auth. Set Cursor secret RAILWAY_API_TOKEN (workspace API token)."
exit 1
