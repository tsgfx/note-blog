#!/usr/bin/env python3
"""清理 COS 中超过保留份数的加密数据库备份。

安全约束：
- 默认只预演（dry-run），必须显式传 --apply 才会发 DELETE
- 只匹配 <prefix>notes_blog_YYYYMMDD_HHMMSS.sql.gz.enc
- --keep 至少为 1，绝不把远端备份清空
- 每个删除后都用签名 HEAD 确认对象已是 404，否则算失败

用法（如用临时密钥，另设 COS_SECURITY_TOKEN）：
  COS_SECRET_ID=xxx COS_SECRET_KEY=xxx python3 scripts/cos-prune.py \
      --bucket 备份桶 --prefix backups/ --keep 30

  # 确认预演输出后再真正删除
  ... python3 scripts/cos-prune.py --bucket ... --keep 30 --apply
"""
import argparse
import datetime
import os
import re
import sys
import urllib.error

from cos_common import (
    call_with_retries,
    delete_object,
    head_object,
    list_objects,
)

BACKUP_NAME = re.compile(r"^notes_blog_(\d{8}_\d{6})\.sql\.gz\.enc$")


def normalize_prefix(prefix):
    if not prefix:
        return ""
    return prefix if prefix.endswith("/") else prefix + "/"


def select_backups(keys, prefix, keep, protect=None):
    """返回 (保留的最新 keep 个, 应清理的旧备份)；未知对象永远不碰。"""
    if keep < 1:
        raise ValueError("keep 必须 >= 1")
    prefix = normalize_prefix(prefix)
    protected_set = set(protect or [])
    candidates = []
    for key in keys:
        if not key.startswith(prefix):
            continue
        match = BACKUP_NAME.fullmatch(key[len(prefix):])
        if not match:
            continue
        try:
            datetime.datetime.strptime(match.group(1), "%Y%m%d_%H%M%S")
        except ValueError:
            continue
        candidates.append(key)
    candidates = sorted(set(candidates), reverse=True)
    protected = [key for key in candidates if key in protected_set]
    normal = [key for key in candidates if key not in protected_set]
    slots = max(0, keep - len(protected))
    kept = sorted(protected + normal[:slots], reverse=True)
    return kept, normal[slots:]


def delete_backup(host, key, secret_id, secret_key):
    """删除并复核：DELETE 成功后再签名 HEAD，必须拿到 404。"""
    try:
        delete_object(host, key, secret_id, secret_key)
    except urllib.error.HTTPError as exc:
        code = exc.code
        exc.close()
        if code != 404:
            raise
    try:
        with head_object(host, key, secret_id, secret_key, signed=True, timeout=15):
            pass
    except urllib.error.HTTPError as exc:
        code = exc.code
        exc.close()
        if code == 404:
            return
        raise
    raise RuntimeError(f"删除返回成功但对象仍存在：{key}")


def prune(host, secret_id, secret_key, prefix, keep, apply=False, attempts=3,
          list_fn=None, protect=None):
    """执行保留策略；返回 (kept, old, deleted, failures)。"""
    prefix = normalize_prefix(prefix)
    keys = (list_fn or list_objects)(host, secret_id, secret_key, prefix)
    kept, old = select_backups(keys, prefix, keep, protect=protect)
    deleted, failures = [], []
    if not apply:
        return kept, old, deleted, failures
    for key in old:
        try:
            call_with_retries(
                lambda key=key: delete_backup(host, key, secret_id, secret_key),
                attempts=attempts,
            )
        except Exception as exc:
            failures.append((key, str(exc)[:160]))
        else:
            deleted.append(key)
    return kept, old, deleted, failures


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--bucket", required=True)
    ap.add_argument("--region", default="ap-beijing")
    ap.add_argument("--prefix", default="backups/")
    ap.add_argument("--keep", type=int, required=True, help="远端保留最近多少份（至少 1）")
    ap.add_argument("--protect", action="append", default=[],
                    help="无论如何都保留的对象键，可重复；备份链路用它保护刚上传的文件")
    ap.add_argument("--apply", action="store_true", help="真正删除；不加只预演")
    ap.add_argument("--retries", type=int, default=2, help="单个对象删除失败后的额外重试次数")
    args = ap.parse_args()
    if args.keep < 1:
        ap.error("--keep 必须 >= 1")

    sid = os.environ.get("COS_SECRET_ID", "")
    skey = os.environ.get("COS_SECRET_KEY", "")
    if not sid or not skey:
        sys.exit("错误：请设置 COS_SECRET_ID / COS_SECRET_KEY 环境变量")

    host = f"{args.bucket}.cos.{args.region}.myqcloud.com"
    kept, old, deleted, failures = prune(
        host,
        sid,
        skey,
        args.prefix,
        args.keep,
        apply=args.apply,
        attempts=args.retries + 1,
        protect=args.protect,
    )
    print(f"匹配到备份 {len(kept) + len(old)} 份：保留 {len(kept)}，待清理 {len(old)}")
    if not args.apply:
        for key in old:
            print(f"  将删除（预演）：{key}")
        print("预演完成，未删除任何对象；确认无误后加 --apply")
        return
    print(f"已删除并复核 {len(deleted)} 份，失败 {len(failures)} 份")
    for key, err in failures:
        print(f"  失败 {key}: {err}")
    if failures:
        sys.exit(1)


if __name__ == "__main__":
    main()
