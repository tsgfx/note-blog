#!/bin/sh
# 把最新一份数据库备份加密后传到腾讯云 COS（异地副本）。
#
#   sh scripts/backup-upload-cos.sh            # 由 backup-cloud.sh 自动调用
#
# 设计取舍：
#   - 不用「服务器推、本机拉」：拉取需要 Mac 每周醒来一次，是最后一条生产依赖。
#     服务器备份完直接上传，Mac 可以长期不开。
#   - **两层保护，缺一不可**：
#       1. 每个对象显式标 `--acl private`，不依赖桶本身的可见性
#          ——就算桶是公有读的，标了 private 的对象匿名 GET 也是 403；
#       2. 上传前先 AES-256 加密，落盘的是密文。
#     只靠加密是不够的：拿到对象的人可以离线慢慢试，而且是「能下载」这件事本身
#     就不该成立。只靠 private 也不够：误把桶改成公有读就等于全裸。
#   - 强烈建议给备份单独开一个私有桶（COS_BUCKET 填它）。复用图片桶只是
#     图省事，对象级 private 兜住了最坏情况。
#   - 密钥与 COS 凭证单独放 /opt/note-blog/.backup-cos.env 与 .backup-key（600），
#     不进仓库；.env 里只写非敏感配置。脚本会拒绝权限过宽的凭证/密钥文件。
#   - COS_BACKUP_KEEP 可选：设置后在每次成功上传后清理远端更旧的加密备份；
#     不设置则只增不减。清理脚本只匹配固定备份文件名，并在删除后 HEAD 复核 404。
#
# 未配置时静默跳过（exit 0）：本功能是可选的，不该让每日备份因此失败。
set -eu

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="${BACKUP_DIR:-$ROOT/backups}"
CONF="${COS_BACKUP_ENV:-/opt/note-blog/.backup-cos.env}"
KEY="${COS_BACKUP_KEY:-/opt/note-blog/.backup-key}"

say() { printf '%s [backup-cos] %s\n' "$(date '+%F %T')" "$*"; }

file_mode() {
  stat -L -c '%a' "$1" 2>/dev/null || stat -L -f '%Lp' "$1" 2>/dev/null || true
}

require_private_file() {
  file="$1"
  label="$2"
  if [ ! -f "$file" ] || [ ! -r "$file" ]; then
    say "✗ 缺少或无法读取${label}：${file}"
    exit 1
  fi
  mode="$(file_mode "$file")"
  case "$mode" in
    600|400) ;;
    *)
      say "✗ ${label}权限过宽（${mode:-未知}），应为 600 或 400：chmod 600 ${file}"
      exit 1
      ;;
  esac
}

if [ ! -f "$CONF" ]; then
  say "未配置 ${CONF}，跳过 COS 上传"
  exit 0
fi
require_private_file "$CONF" "备份配置"

# shellcheck disable=SC1090
. "$CONF"

: "${COS_SECRET_ID:?备份配置缺少 COS_SECRET_ID}"
: "${COS_SECRET_KEY:?备份配置缺少 COS_SECRET_KEY}"
: "${COS_BUCKET:?备份配置缺少 COS_BUCKET}"
COS_REGION="${COS_REGION:-ap-beijing}"
COS_BACKUP_PREFIX="${COS_BACKUP_PREFIX:-backups/}"
# 规范成带尾斜杠：cos-upload.py 的 rel() 会自己补，但下面拼校验 URL 时不会，
# 填成 `backups`（漏斜杠）就会去查 backupsNAME 这个不存在的键、误判上传失败。
case "$COS_BACKUP_PREFIX" in
  */) ;;
  *) COS_BACKUP_PREFIX="${COS_BACKUP_PREFIX}/" ;;
esac
export COS_SECRET_ID COS_SECRET_KEY
[ -n "${COS_SECURITY_TOKEN:-}" ] && export COS_SECURITY_TOKEN

if [ -n "${COS_BACKUP_KEEP:-}" ]; then
  case "$COS_BACKUP_KEEP" in
    *[!0-9]*|'')
      say "✗ COS_BACKUP_KEEP 必须是正整数：${COS_BACKUP_KEEP}"
      exit 1
      ;;
  esac
  [ "$COS_BACKUP_KEEP" -ge 1 ] || {
    say "✗ COS_BACKUP_KEEP 至少为 1，拒绝清空远端备份"
    exit 1
  }
fi

if [ ! -f "$KEY" ]; then
  say "缺少加密密钥 ${KEY}（openssl rand -base64 32 > ${KEY}; chmod 600 ${KEY}）"
  exit 1
fi
require_private_file "$KEY" "加密密钥"
[ -s "$KEY" ] || {
  say "✗ 加密密钥为空：${KEY}"
  exit 1
}

LATEST=$(ls -1t "$DEST"/notes_blog_*.sql.gz 2>/dev/null | head -1)
[ -n "$LATEST" ] || {
  say "找不到数据库备份（先跑一次 backup.sh）"
  exit 1
}

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT INT TERM

NAME="$(basename "$LATEST").enc"
say "加密 $(basename "$LATEST") → ${NAME}"
openssl enc -aes-256-cbc -salt -pbkdf2 -iter 200000 \
  -in "$LATEST" -out "$TMP/$NAME" -pass file:"$KEY"

say "上传到 cos://${COS_BUCKET}/${COS_BACKUP_PREFIX}${NAME}（private）"
python3 "$ROOT/scripts/cos-upload.py" \
  --dir "$TMP" --bucket "$COS_BUCKET" --region "$COS_REGION" \
  --prefix "$COS_BACKUP_PREFIX" --workers 1 \
  --acl private --cache-policy none

# cos-upload 在上传后已经用签名 HEAD 校验了对象存在、大小与 ETag；
# 这里再验证安全性质：匿名拿不到。
#   - 公有桶 + private 对象：匿名 HEAD 应回 403
#   - 私有桶：同样 403
# 如果这里回 200，说明 ACL 没生效（或桶策略覆盖了），要当失败处理。
URL="https://${COS_BUCKET}.cos.${COS_REGION}.myqcloud.com/${COS_BACKUP_PREFIX}${NAME}"
# 注意别写成 `curl ... || echo 000`：curl 连接失败时 -w 已经会输出 000，
# 再 echo 一个就拼成 "000000"，落不进下面的 000 分支，反而走 *) 报「数据暴露」。
# 网络失败不能当通过：重试三次仍拿不到 403，就说明安全性质尚未被确认。
ATTEMPT=1
while :; do
  CODE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 -I "$URL" || true)
  [ -n "$CODE" ] || CODE=000
  case "$CODE" in
    403)
      say "匿名访问校验通过（HTTP 403，未授权读不到）"
      break
      ;;
    404)
      say "匿名访问校验：对象不存在？检查上传结果（HTTP 404）"
      exit 1
      ;;
    000)
      if [ "$ATTEMPT" -ge 3 ]; then
        say "✗ 匿名访问校验连续 3 次网络失败，无法确认备份不可公开读取"
        exit 1
      fi
      say "匿名访问校验网络失败（第 ${ATTEMPT} 次），重试"
      ATTEMPT=$((ATTEMPT + 1))
      sleep 2
      ;;
    *)
      say "✗ 匿名可以访问（HTTP ${CODE}），ACL 未生效——备份数据暴露，请立即处理"
      exit 1
      ;;
  esac
done

if [ -n "${COS_BACKUP_KEEP:-}" ]; then
  say "清理远端旧备份（保留最近 ${COS_BACKUP_KEEP} 份）"
  if ! python3 "$ROOT/scripts/cos-prune.py" \
    --bucket "$COS_BUCKET" --region "$COS_REGION" --prefix "$COS_BACKUP_PREFIX" \
    --keep "$COS_BACKUP_KEEP" --protect "${COS_BACKUP_PREFIX}${NAME}" --apply; then
    say "✗ 远端旧备份清理失败（本次备份已上传成功，请检查上方输出）"
    exit 1
  fi
else
  say "未设置 COS_BACKUP_KEEP，跳过远端旧备份清理"
fi

# 恢复方式（把 .enc 解回 SQL）：
#   openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 \
#     -in notes_blog_XXX.sql.gz.enc -pass file:/opt/note-blog/.backup-key \
#     | gunzip | mysql -u root -p notes_blog
say "完成"
