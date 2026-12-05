#!/bin/sh
# 在服务器上部署：git pull → 只重建内容变了的服务 → 等健康。
#
#   sh deploy/pull-deploy.sh
#   sh deploy/pull-deploy.sh --force backend,frontend   # 内容没变也重建
#
# 为什么改成服务器拉取：
#   以前由本机 scripts/deploy-cloud.sh 打包 scp 上云，Mac 是唯一的部署入口；
#   现在代码在 GitHub，服务器自己 pull，本机不开机也能发版。
#   代价是服务器必须能连 GitHub（国内 ECS 实测可达；不通就退回本机推送）。
#
# 前提：/opt/note-blog 是一个 git 工作树，且工作区干净。
# 首次把旧目录转成 git 工作树的步骤见 deploy/README.md。
set -eu

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

COMPOSE="docker-compose.prod.yml"
FORCE_SERVICES=""

while [ $# -gt 0 ]; do
  case "$1" in
    --force) FORCE_SERVICES="${2:-}"; shift ;;
    --force=*) FORCE_SERVICES="${1#*=}" ;;
    *) printf '未知参数：%s（可用：--force backend,frontend,caddy）\n' "$1" >&2; exit 2 ;;
  esac
  shift
done

info() { printf '\033[36m›\033[0m %s\n' "$1"; }
ok() { printf '\033[32m✓\033[0m %s\n' "$1"; }
warn() { printf '\033[33m!\033[0m %s\n' "$1"; }
die() {
  printf '\033[31m✗\033[0m %s\n' "$1" >&2
  exit 1
}

[ -d .git ] || die "当前目录不是 git 仓库。首次转换步骤见 deploy/README.md"
[ -f "$COMPOSE" ] || die "找不到 ${COMPOSE}，请在项目根目录执行"

# 手工改过服务器上的受控文件时，pull 会冲突。先停下来说清楚，别半途覆盖。
if ! git diff --quiet || ! git diff --cached --quiet; then
  git status --short >&2
  die "工作区有未提交改动：先确认并提交/还原（服务器上不应该手改受控文件）"
fi

PREV=$(git rev-parse HEAD)
info "拉取 origin"
# 国内到 GitHub 的 TLS 会话会被随机掐断（实测 GnuTLS recv error -110 与
# 133 秒后 Couldn't connect 交替出现，隔几秒重试就通）。一次失败就中止会让
# 部署变成「多试几次」，所以这里自己重试，而不是把抖动留给人工判断。
MAX_PULL_ATTEMPTS="${MAX_PULL_ATTEMPTS:-4}"
try_pull() {
  i=1
  while [ "$i" -le "$MAX_PULL_ATTEMPTS" ]; do
    if git pull --ff-only; then
      return 0
    fi
    [ "$i" -lt "$MAX_PULL_ATTEMPTS" ] || break
    warn "第 ${i} 次拉取失败，$((i * 10)) 秒后重试"
    sleep $((i * 10))
    i=$((i + 1))
  done
  return 1
}

try_pull || die "拉取失败：连续 ${MAX_PULL_ATTEMPTS} 次都连不上 GitHub（网络问题，不是代码问题）
  自查：curl -sI --max-time 10 https://github.com | head -1
  彻底不通时只能从别处推：在本机 git push 后，用 ssh 把裸仓库传上来再 fetch"
NEW=$(git rev-parse HEAD)

if [ "$PREV" = "$NEW" ]; then
  if [ -z "$FORCE_SERVICES" ]; then
    ok "已是最新（$(git rev-parse --short HEAD)），无需重建"
    exit 0
  fi
  CHANGES=""
  info "内容未变，按 --force 重建：${FORCE_SERVICES}"
else
  CHANGES=$(git diff --name-status "$PREV" "$NEW")
  info "更新：$(git log -1 --format='%h %s' "$NEW")"
fi

# 只看路径列：--name-status 每行是「状态<TAB>路径」，匹配行首会永远不命中
PATHS=$(printf '%s\n' "$CHANGES" | awk '{ print $NF }')

SERVICES=""
if printf '%s\n' "$PATHS" | grep -qE '^backend/|^db/|^'"$COMPOSE"'$'; then
  SERVICES="$SERVICES backend"
fi
if printf '%s\n' "$PATHS" | grep -qE '^frontend/|^'"$COMPOSE"'$'; then
  SERVICES="$SERVICES frontend"
fi
# edge.conf 是挂进 frontend 容器的，不在 frontend/ 下，必须显式重启
if printf '%s\n' "$PATHS" | grep -qE '^deploy/nginx/'; then
  SERVICES="$SERVICES frontend"
fi
if printf '%s\n' "$PATHS" | grep -qE '^deploy/Caddyfile$|^'"$COMPOSE"'$'; then
  SERVICES="$SERVICES caddy"
fi
SERVICES=$(printf '%s' "$SERVICES" | sed 's/^ *//')

if [ -n "$FORCE_SERVICES" ]; then
  SERVICES=$(printf '%s' "$FORCE_SERVICES" | tr ',' ' ')
fi

if [ -z "$SERVICES" ]; then
  ok "只改了文档/脚本，无需重建容器"
  exit 0
fi

# 版本号必须每次发版都更新，不能只在重建 backend 时更新：
# docker compose up 会连带重建 depends_on 链上的 backend（即使只发前端），
# 若此时 .env 里是旧版本号，/api/health 会永远停留在上一次后端发版的 commit，
# 排障时无法确认线上到底跑着哪版。反正容器每次发版都会变，版本号跟着 HEAD 走才对。
SHORT=$(git rev-parse --short HEAD)
if grep -q '^APP_VERSION=' .env; then
  sed -i "s|^APP_VERSION=.*|APP_VERSION=${SHORT}|" .env
else
  printf 'APP_VERSION=%s\n' "$SHORT" >>.env
fi
ok "APP_VERSION → ${SHORT}"

info "重建：${SERVICES}（首次构建可能要几分钟）"
# --no-deps：只重建目标服务本身。否则发前端会把 depends_on 链上的
# backend 连带重建，造成几秒不必要的服务中断（2026-12-02 实测发生）。
# shellcheck disable=SC2086
docker compose -f "$COMPOSE" up -d --build --no-deps $SERVICES

# Caddyfile / edge.conf 是 bind mount，文件内容变化 compose 检测不到（镜像和挂载
# 规格都没变），up -d 只会显示 "Running"，容器里仍是旧配置——2026-12-05 实测：
# 新增的爬虫改写没生效，手动 restart caddy 后才加载。文件变了就显式重启。
# caddy 先校验再重启：配置写坏时宁可保留旧配置继续服务，也不要重启失败把站打挂。
if printf '%s\n' "$PATHS" | grep -qE '^deploy/Caddyfile$'; then
  info "校验 Caddyfile"
  docker compose -f "$COMPOSE" exec -T caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null \
    || die "Caddyfile 校验失败，未重启 caddy（旧配置仍在服务）"
  info "重启 caddy 加载新配置"
  docker compose -f "$COMPOSE" restart caddy
fi
if printf '%s\n' "$PATHS" | grep -qE '^deploy/nginx/'; then
  info "重启 frontend 加载新 edge.conf"
  docker compose -f "$COMPOSE" restart frontend
fi

info "等待服务就绪"
# 域名上线后 Caddy 会把 80 上的请求 308 跳到 https，直接 curl http://127.0.0.1/api/health
# 拿到的是一个空 body 的跳转响应，永远等不到 "status":"up"（2026-11-20 踩过：部署明明
# 成功却报「等了两分钟还没 up」）。所以按 .env 里的 DOMAIN 选协议：
#   DOMAIN 形如 :80（纯端口、IP 直连站）→ 走 http
#   DOMAIN 是真实域名 → 走 https，并用 --resolve 把域名钉回回环，不依赖公网 DNS
# 不用 curl -L 是因为跳转目标写的是域名，服务器上解析不到它，跟着跳只会失败。
SITE_HOST=$(sed -n 's/^DOMAIN=//p' .env | tr -d '"' | head -1)
I=0
while [ "$I" -lt 40 ]; do
  if [ -n "$SITE_HOST" ] && [ "${SITE_HOST#:}" = "$SITE_HOST" ]; then
    HEALTH=$(curl -s --noproxy '*' --max-time 5 \
      --resolve "${SITE_HOST}:443:127.0.0.1" "https://${SITE_HOST}/api/health" || true)
  else
    HEALTH=$(curl -s --noproxy '*' --max-time 5 http://127.0.0.1/api/health || true)
  fi
  if printf '%s' "$HEALTH" | grep -q '"status":"up"'; then
    ok "后端 up"
    printf '%s\n' "$HEALTH" | sed 's/^/  /'
    break
  fi
  I=$((I + 1))
  sleep 3
done
[ "$I" -lt 40 ] || die "等了两分钟还没 up，看 docker compose -f ${COMPOSE} logs backend
  自查：curl -s --resolve ${SITE_HOST:-tsgfx.top}:443:127.0.0.1 https://${SITE_HOST:-tsgfx.top}/api/health"

printf '\n'
ok "部署完成：$(git rev-parse --short HEAD)"
