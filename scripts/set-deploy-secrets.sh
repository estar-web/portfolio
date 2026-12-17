#!/usr/bin/env bash
# GitHub Actions の自動デプロイ（.github/workflows/deploy.yml）に必要な Secrets を、このリポジトリに登録する。
# 値は画面に出さない（gh secret set に標準入力で渡す）。登録した名前だけを表示する。
#
#   scripts/set-deploy-secrets.sh
#
# 読むもの:
#   .env の MICROCMS_SERVICE_DOMAIN / MICROCMS_API_KEY（サイトのビルド用の読み取りキー）と DEPLOY_HOST / DEPLOY_USER
#   ~/.ssh/portfolio_deploy … デプロイ専用の秘密鍵（DEPLOY_SSH_KEY_FILE で変えられる）
#   ~/.ssh/known_hosts の [DEPLOY_HOST]:10022 の行 … サーバーの鍵（先に一度 ssh で接続しておく）
# SSH のポートは Xserver の 10022（DEPLOY_SSH_PORT で変えられる）。.env の DEPLOY_PORT は FTP 用なので使わない。
set -euo pipefail

cd "$(dirname "$0")/.."

envval() {
  sed -n "s/^$1=//p" .env | head -1 | sed -e "s/^[\"']//" -e "s/[\"']\$//"
}

KEY_FILE="${DEPLOY_SSH_KEY_FILE:-$HOME/.ssh/portfolio_deploy}"
PORT="${DEPLOY_SSH_PORT:-10022}"
HOST="$(envval DEPLOY_HOST)"

if [[ ! -f "$KEY_FILE" ]]; then
  echo "デプロイ用の秘密鍵 $KEY_FILE がありません。" >&2
  exit 1
fi

MICROCMS_SERVICE_DOMAIN="$(envval MICROCMS_SERVICE_DOMAIN)"
MICROCMS_API_KEY="$(envval MICROCMS_API_KEY)"
DEPLOY_SSH_KEY="$(cat "$KEY_FILE")"
DEPLOY_KNOWN_HOSTS="$(ssh-keygen -F "[$HOST]:$PORT" 2>/dev/null | grep -v '^#' || true)"
DEPLOY_HOST="$HOST"
DEPLOY_USER="$(envval DEPLOY_USER)"
DEPLOY_PORT="$PORT"

NAMES="MICROCMS_SERVICE_DOMAIN MICROCMS_API_KEY DEPLOY_SSH_KEY DEPLOY_KNOWN_HOSTS DEPLOY_HOST DEPLOY_USER DEPLOY_PORT"

# 1 つでも空なら、何も登録せずに止める
for name in $NAMES; do
  if [[ -z "${!name}" ]]; then
    echo "$name の値が空です。何も登録せずに止めます。" >&2
    if [[ "$name" == DEPLOY_KNOWN_HOSTS ]]; then
      echo "先に ssh -p $PORT で一度サーバーに接続して、known_hosts にサーバーの鍵を入れてください。" >&2
    fi
    exit 1
  fi
done

for name in $NAMES; do
  printf '%s' "${!name}" | gh secret set "$name" >/dev/null
  echo "登録しました: $name"
done
