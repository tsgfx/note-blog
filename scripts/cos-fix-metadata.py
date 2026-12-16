#!/usr/bin/env python3
"""给 COS 桶里的存量图片对象回填正确的 Content-Type 与 Cache-Control。

实现路径：GET 原对象 → 带正确头 PUT 回原键。同桶 copy-in-place 的
x-cos-metadata-directive=Replace 在 COS 上对「复制到自己」无效（返回 200 但头不变），
真实上传是唯一可靠的写法；2238 个对象 × 平均 ~80KB 从 ECS 内网走一遍，
总流量约 200MB，几分钟完成。

用法（密钥走环境变量）：
  COS_SECRET_ID=xxx COS_SECRET_KEY=xxx python3 scripts/cos-fix-metadata.py \
      --bucket note-blog-img-1324019419 --region ap-beijing

特性：
- 先 HEAD 检查：Content-Type 与 Cache-Control 都已正确的对象直接跳过（幂等）
- 按扩展名映射 Content-Type（png/jpg/jpeg/gif/webp/svg），未知扩展跳过并报告
- Cache-Control: max-age=31536000, immutable（图片 Key 即内容，与站点 /assets/ 同策略）
- 8 线程并发 + 失败重试一次；--dry-run 只统计不改任何对象
"""
import argparse
import hashlib
import hmac
import os
import re
import sys
import time
import urllib.request
import urllib.error
from concurrent.futures import ThreadPoolExecutor, as_completed
from urllib.parse import quote

CONTENT_TYPES = {
    "png": "image/png",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "gif": "image/gif",
    "webp": "image/webp",
    "svg": "image/svg+xml",
}
CACHE_CONTROL = "max-age=31536000, immutable"

def signature(method, key, headers):
    """COS 签名 v1。带自定义头时必须把它们列入 q-header-list，值为严格 URL 编码；
    HttpString 的头段用 & 连接，与 COS 服务端 FormatString 一致。"""
    safe = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.~"
    now = str(int(time.time()) - 60)
    keytime = f"{now};{int(time.time()) + 600}"
    signkey = hmac.new(os.environ["COS_SECRET_KEY"].encode(), keytime.encode(), hashlib.sha1).hexdigest()
    pairs = sorted((k.lower(), v.strip()) for k, v in headers.items() if k.lower() != "authorization")
    header_block = "&".join(f"{quote(k, safe=safe)}={quote(v, safe=safe)}" for k, v in pairs)
    header_list = ";".join(k for k, _ in pairs)
    httpstring = f"{method.lower()}\n/{key}\n\n{header_block}\n"
    sig_part = hashlib.sha1(httpstring.encode()).hexdigest()
    stringtosign = f"sha1\n{keytime}\n{sig_part}\n"
    sig = hmac.new(signkey.encode(), stringtosign.encode(), hashlib.sha1).hexdigest()
    return ("q-sign-algorithm=sha1&q-ak=" + os.environ["COS_SECRET_ID"] +
            "&q-sign-time=" + keytime + "&q-key-time=" + keytime +
            "&q-header-list=" + header_list + "&q-url-param-list=&q-signature=" + sig)

def list_objects(host, sid, skey, prefix=""):
    """列举对象。COS 允许 query 不参与签名（q-url-param-list 为空），
    带参数签名对编码顺序极其挑剔，这里沿用与备份脚本一致的简单签名。"""
    keys, marker = [], ""
    while True:
        query = "max-keys=1000"
        if marker:
            query += f"&marker={quote(marker, safe='')}"
        if prefix:
            query += f"&prefix={quote(prefix, safe='')}"
        now = str(int(time.time()) - 60)
        keytime = f"{now};{int(time.time()) + 600}"
        signkey = hmac.new(skey.encode(), keytime.encode(), hashlib.sha1).hexdigest()
        sig_part = hashlib.sha1(b"get\n/\n\n\n").hexdigest()
        stringtosign = f"sha1\n{keytime}\n{sig_part}\n"
        sig = hmac.new(signkey.encode(), stringtosign.encode(), hashlib.sha1).hexdigest()
        auth = ("q-sign-algorithm=sha1&q-ak=" + sid + "&q-sign-time=" + keytime +
                "&q-key-time=" + keytime + "&q-header-list=&q-url-param-list=&q-signature=" + sig)
        req = urllib.request.Request(f"https://{host}/?{query}", headers={"Authorization": auth})
        with urllib.request.urlopen(req, timeout=30) as r:
            body = r.read().decode()
        page = re.findall(r"<Key>([^<]+)</Key>", body)
        keys += page
        if "<IsTruncated>true</IsTruncated>" not in body:
            break
        next_marker = re.search(r"<NextMarker>([^<]*)</NextMarker>", body)
        if next_marker and next_marker.group(1):
            marker = next_marker.group(1)
        elif page:
            marker = page[-1]
        else:
            break
    return keys

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--bucket", required=True)
    ap.add_argument("--region", default="ap-beijing")
    ap.add_argument("--prefix", default="", help="只处理这个对象键前缀，如 博客/")
    ap.add_argument("--workers", type=int, default=8)
    ap.add_argument("--dry-run", action="store_true", help="只统计要改多少，不真的改")
    args = ap.parse_args()

    sid = os.environ.get("COS_SECRET_ID", "")
    skey = os.environ.get("COS_SECRET_KEY", "")
    if not sid or not skey:
        sys.exit("错误：请设置 COS_SECRET_ID / COS_SECRET_KEY 环境变量")

    host = f"{args.bucket}.cos.{args.region}.myqcloud.com"
    keys = list_objects(host, sid, skey, args.prefix)
    print(f"桶内 {len(keys)} 个对象（prefix={args.prefix or '全部'}）")

    todo, ok_already, unknown = [], 0, []
    for key in keys:
        ext = key.rsplit(".", 1)[-1].lower() if "." in key else ""
        ctype = CONTENT_TYPES.get(ext)
        if ctype is None:
            unknown.append(key)
            continue
        try:
            with urllib.request.urlopen(urllib.request.Request(f"https://{host}/{quote(key)}", method="HEAD"), timeout=15) as r:
                if r.headers.get("Content-Type") == ctype and r.headers.get("Cache-Control") == CACHE_CONTROL:
                    ok_already += 1
                    continue
        except urllib.error.HTTPError as e:
            print(f"HEAD 异常 {key}: {e.code}")
            continue
        todo.append((key, ctype))
    print(f"已正确 {ok_already}，待修改 {len(todo)}，非图片扩展 {len(unknown)}")

    if args.dry_run:
        for k in unknown[:10]:
            print(f"  非图片：{k}")
        return

    done = ok = fail = 0
    failures = []

    def fix(item):
        key, ctype = item
        g = {"Authorization": signature("get", key, {})}
        with urllib.request.urlopen(urllib.request.Request(f"https://{host}/{quote(key)}", headers=g), timeout=120) as r:
            body = r.read()
        headers = {"Content-Type": ctype, "Cache-Control": CACHE_CONTROL}
        headers["Authorization"] = signature("put", key, headers)
        req = urllib.request.Request(f"https://{host}/{quote(key)}", data=body, method="PUT", headers=headers)
        with urllib.request.urlopen(req, timeout=120):
            return key

    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        futures = {pool.submit(fix, item): item for item in todo}
        for fut in as_completed(futures):
            done += 1
            item = futures[fut]
            try:
                fut.result()
                ok += 1
            except Exception:
                try:
                    fix(item)
                    ok += 1
                except Exception as e2:
                    fail += 1
                    failures.append((item[0], str(e2)[:100]))
            if done % 200 == 0:
                print(f"进度 {done}/{len(todo)} 成功 {ok} 失败 {fail}")

    print(f"\n完成：成功 {ok}，失败 {fail}")
    for key, err in failures[:20]:
        print(f"  失败 {key}: {err}")
    sys.exit(1 if failures else 0)

if __name__ == "__main__":
    main()
