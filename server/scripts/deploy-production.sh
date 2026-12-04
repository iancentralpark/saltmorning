#!/usr/bin/env bash
# Mr. Park Online (mrpark.online) production deploy helper.
# Prefer GitHub-connected redeploy. Never use `railway up` from an agent VM
# (that overwrites production with a local snapshot and caused past rollbacks).
set -euo pipefail
cd "$(dirname "$0")/.."

PROJECT_ID="2488c038-0b92-4f59-b406-dc79a7f0386a"
ENVIRONMENT_ID="1a7b2964-9c89-4e35-98fa-d3a1c5df5ec6"
SERVICE_ID="6df79d56-a79e-4056-8a22-c7f566d158b1"
SERVICE="mrpark-class-api"
RAILWAY="npx @railway/cli"

echo "WARNING: This service historically had no GitHub repoTriggers."
echo "If GraphQL latestCommit redeploys an old image, connect the GitHub"
echo "repo in Railway first, or fix the service source — do not railway up."
echo

deploy_via_graphql() {
  local token="$1"
  local label="$2"
  echo "=== Auth: $label (GraphQL serviceInstanceDeploy) ==="
  local resp
  resp=$(curl -sS -X POST https://backboard.railway.com/graphql/v2 \
    -H "Content-Type: application/json" \
    -H "Authorization: Bearer ${token}" \
    -d "{\"query\":\"mutation { serviceInstanceDeploy(serviceId: \\\"${SERVICE_ID}\\\", environmentId: \\\"${ENVIRONMENT_ID}\\\", latestCommit: true) }\"}")
  if echo "$resp" | grep -q '"serviceInstanceDeploy": *true'; then
    echo "  Triggered deploy of ${SERVICE} (latestCommit=true)."
    return 0
  fi
  echo "GraphQL deploy failed:"
  echo "$resp"
  return 1
}

if [[ -n "${RAILWAY_API_TOKEN:-}" ]]; then
  deploy_via_graphql "$RAILWAY_API_TOKEN" "RAILWAY_API_TOKEN" || exit 1
elif [[ -n "${RAILWAY_TOKEN:-}" ]]; then
  if ! deploy_via_graphql "$RAILWAY_TOKEN" "RAILWAY_TOKEN"; then
    echo "=== Fallback: CLI redeploy with RAILWAY_TOKEN ==="
    $RAILWAY redeploy --from-source -y \
      -p "$PROJECT_ID" -e production -s "$SERVICE"
  fi
elif $RAILWAY whoami >/dev/null 2>&1; then
  echo "=== Auth: CLI login session ==="
  $RAILWAY link -p "$PROJECT_ID" -e production -s "$SERVICE" >/dev/null 2>&1 || true
  echo "=== Deploy from source ==="
  $RAILWAY redeploy --from-source -y --service "$SERVICE"
else
  echo "No Railway auth. Set Cursor secret RAILWAY_API_TOKEN (workspace API token),"
  echo "or RAILWAY_TOKEN, or run: npx @railway/cli login"
  exit 1
fi

echo "=== Done. Verify: curl -s https://mrpark.online/api/health ==="
echo "Expect portalBuild to match server/src/routes.js after a successful Git-linked deploy."
