#!/usr/bin/env python3
"""把本地资产目录整体同步到腾讯云 COS（保持相对路径）。

用法（密钥走环境变量，不落盘；临时密钥另设 COS_SECURITY_TOKEN）：
  COS_SECRET_ID=xxx COS_SECRET_KEY=xxx python3 scripts/cos-upload.py \
      --dir storage/assets --bucket note-blog-img-1324019419 --region ap-beijing

备份上云（对象标记 private，不依赖桶的可见性）：
  python3 scripts/cos-upload.py --dir /tmp/enc --bucket ... --prefix backups/ \
      --acl private --cache-policy none --workers 1

特性：
- 幂等续传：先签名 HEAD；大小一致且简单 ETag 等于本地 MD5 才跳过
- 上传后默认再 HEAD 校验大小/ETag，备份对象不会「看似传完实则不在」
- 缓存策略按 key 区分：uploads/YYYY/<uuid> 一年 immutable；迁移旧图稳定路径一天
- 8 线程并发，限流/5xx/网络错误指数退避重试；4xx 业务错误立即失败
- 相对路径直接作为 COS Key（与 /api/assets/<path> 一一对应）
"""
import argparse
import os
import sys
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

from cos_common import (
    CONTENT_TYPES,
    IMMUTABLE_CACHE_CONTROL,
    asset_cache_control,
    call_with_retries,
    head_object,
    md5_file,
    object_url,
    simple_etag,
    with_auth,
)


def put_object(host, key, path, content_type, cache_control, acl, sid, skey):
    """简单 PUT 上传一个本地文件；显式 Content-Length 并流式发送。"""
    headers = {
        "Content-Type": content_type,
        # 文件对象流式上传时 urllib 不会自动推 Content-Length（否则会退成
        # Transfer-Encoding: chunked，COS 对简单 PUT 不应依赖这条路径）。
        # 显式长度也让这个关键头进入签名。
        "Content-Length": str(path.stat().st_size),
    }
    if cache_control is not None:
        headers["Cache-Control"] = cache_control
    if acl != "default":
        headers["x-cos-acl"] = acl
    headers = with_auth("put", key, sid, skey, headers=headers)
    # urllib 支持文件对象流式发送；不要 read_bytes()，否则加密备份这类
    # 几百 MB 文件会完整进内存。Content-Length 已在上面显式放入签名头。
    with path.open("rb") as body:
        req = urllib.request.Request(
            object_url(host, key), data=body, method="PUT", headers=headers)
        with urllib.request.urlopen(req, timeout=120):
            pass


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dir", required=True)
    ap.add_argument("--bucket", required=True)
    ap.add_argument("--region", default="ap-beijing")
    ap.add_argument("--prefix", default="", help="对象键前缀，如 backups/")
    ap.add_argument("--workers", type=int, default=8)
    ap.add_argument("--retries", type=int, default=2, help="每个对象失败后的额外重试次数（默认 2）")
    ap.add_argument("--force", action="store_true", help="不做增量判断，全部重新上传")
    ap.add_argument("--no-verify", action="store_true", help="上传后不做签名 HEAD 校验（不建议）")
    ap.add_argument(
        "--cache-policy",
        choices=["assets", "immutable", "none"],
        default="assets",
        help="assets=按 key 稳定性区分（默认）；immutable=全部一年；none=不写 Cache-Control",
    )
    # 对象的 ACL：默认 default（跟随桶的读写权限）。
    # 备份上云时传 private，**不依赖桶本身的可见性**——
    # 万一桶是公有读的，标记 private 的对象也不会被匿名 GET 到。
    ap.add_argument("--acl", default="default", choices=["default", "private"])
    # 现在默认就是签名 HEAD：公有/私有对象都适用，也避免把私有对象的 403 当成不存在。
    # 保留 --signed-head 只是为了兼容旧命令；新命令不需要显式传。
    head_group = ap.add_mutually_exclusive_group()
    head_group.add_argument("--signed-head", action="store_true",
                            help="兼容旧用法；当前默认就是签名 HEAD")
    head_group.add_argument("--anonymous-head", action="store_true",
                            help="增量判断改用匿名 HEAD（仅适合公有读桶）")
    args = ap.parse_args()

    sid = os.environ.get("COS_SECRET_ID", "")
    skey = os.environ.get("COS_SECRET_KEY", "")
    if not sid or not skey:
        sys.exit("错误：请设置 COS_SECRET_ID / COS_SECRET_KEY 环境变量")

    root = Path(args.dir).resolve()
    if not root.is_dir():
        sys.exit(f"错误：目录不存在：{root}")
    files = sorted(p for p in root.rglob("*") if p.is_file())
    host = f"{args.bucket}.cos.{args.region}.myqcloud.com"
    print(f"本地 {len(files)} 个文件，目标 https://{host}/")

    prefix = args.prefix
    if prefix and not prefix.endswith("/"):
        prefix += "/"

    def rel(p):
        return prefix + p.relative_to(root).as_posix()

    def cache_control_for(key):
        if args.cache_policy == "none":
            return None
        if args.cache_policy == "immutable":
            return IMMUTABLE_CACHE_CONTROL
        return asset_cache_control(key)

    signed_head = not args.anonymous_head

    def remote_matches(p, key):
        """远端是否已经是同一份内容。大小只是粗筛；简单 ETag 必须再对 MD5。"""
        try:
            with call_with_retries(
                    lambda: head_object(host, key, sid, skey, signed=signed_head, timeout=15),
                    attempts=2) as r:
                remote_size = int(r.headers.get("Content-Length", -1))
                if remote_size != p.stat().st_size:
                    return False
                etag = simple_etag(r.headers.get("ETag"))
                # 分块上传的 ETag 形如 md5-分片数，不能当内容 MD5。此时只能退回大小判断；
                # 本脚本用简单 PUT，重传一次后下一轮就能做严格校验。
                if etag is None:
                    return True
                return etag == md5_file(p)
        except urllib.error.HTTPError as e:
            if e.code in (403, 404):
                return False
            print(f"HEAD 异常 {key}: HTTP {e.code}，按待上传处理")
        except Exception as e:
            print(f"HEAD 异常 {key}: {e}，按待上传处理")
        return False

    # 先做增量判断。HEAD 失败时宁可重传，也不能把未上传误判成已完成。
    todo, skipped = [], 0
    for p in files:
        key = rel(p)
        if not args.force and remote_matches(p, key):
            skipped += 1
            continue
        todo.append(p)
    print(f"跳过已存在 {skipped}，待上传 {len(todo)}")

    def verify_uploaded(p, key, expected_md5):
        """上传后的读回校验。匿名 403 不能证明对象存在，必须用签名 HEAD。"""
        with head_object(host, key, sid, skey, signed=True, timeout=15) as r:
            remote_size = int(r.headers.get("Content-Length", -1))
            if remote_size != p.stat().st_size:
                raise RuntimeError(f"上传校验失败：远端大小 {remote_size} != 本地 {p.stat().st_size}")
            etag = simple_etag(r.headers.get("ETag"))
            if etag is not None and etag != expected_md5:
                raise RuntimeError(f"上传校验失败：远端 ETag {etag} != 本地 MD5 {expected_md5}")

    def upload_once(p, key, expected_md5):
        ext = p.suffix.lstrip(".").lower()
        put_object(
            host,
            key,
            p,
            CONTENT_TYPES.get(ext, "application/octet-stream"),
            cache_control_for(key),
            args.acl,
            sid,
            skey,
        )
        if not args.no_verify:
            verify_uploaded(p, key, expected_md5)
        return key

    def upload(p):
        key = rel(p)
        expected_md5 = None if args.no_verify else md5_file(p)
        return call_with_retries(
            lambda: upload_once(p, key, expected_md5),
            attempts=args.retries + 1,
        )

    done = ok = fail = 0
    failures = []

    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        futures = {pool.submit(upload, p): p for p in todo}
        for fut in as_completed(futures):
            p = futures[fut]
            done += 1
            try:
                fut.result()
                ok += 1
            except Exception as e:
                fail += 1
                failures.append((rel(p), str(e)[:160]))
            if done % 100 == 0:
                print(f"进度 {done}/{len(todo)} 成功 {ok} 失败 {fail}")

    print(f"\n完成：成功 {ok}，失败 {fail}（本轮跳过 {skipped}）")
    for key, err in failures[:20]:
        print(f"  失败 {key}: {err}")
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
