#!/usr/bin/env python3
"""给 COS 桶里的存量图片对象回填正确的 Content-Type 与 Cache-Control。

用法（密钥走环境变量）：
  COS_SECRET_ID=xxx COS_SECRET_KEY=xxx python3 scripts/cos-fix-metadata.py \
      --bucket note-blog-img-1324019419 --region ap-beijing

建议先预演：
  python3 scripts/cos-fix-metadata.py --bucket ... --prefix Java/ --dry-run
  python3 scripts/cos-fix-metadata.py --bucket ... --prefix Java/ --limit 20

特性：
- 先签名 HEAD 检查：Content-Type 与 Cache-Control 都已正确的对象直接跳过（幂等）
- 缓存策略按 key 稳定性区分：uploads/YYYY/<uuid> 一年 immutable；
  迁移旧图的标题式稳定路径一天缓存（同名换图不会卡住一年）
- 默认优先 PUT Object - Copy 原地替换元数据（正确的枚举值是 Replaced，不是 Replace），
  失败再回退 GET → PUT；copy 模式不经过本机流量
- 列表响应用 XML 解析而不是正则，key 里的 &/< 等实体会正确解码
- 修改后默认签名 HEAD 复核最终元数据，复核失败会让脚本非零退出
- 限流/5xx/网络错误指数退避重试；4xx 业务错误立即失败
"""
import argparse
import os
import shutil
import sys
import tempfile
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from urllib.parse import quote

from cos_common import (
    CONTENT_TYPES,
    IMMUTABLE_CACHE_CONTROL,
    STABLE_ASSET_CACHE_CONTROL,
    asset_cache_control,
    cache_control_equivalent,
    call_with_retries,
    encode_query,
    head_object,
    object_url,
    with_auth,
    xml_root,
    xml_text,
    xml_texts,
)

# PUT/Copy 替换元数据时，未带过去的响应元数据会丢。这里保留常见的对象元数据；
# Content-Type 与 Cache-Control 是本次要重写的两项，不能原样保留。
PRESERVED_EXACT_HEADERS = {
    "content-disposition",
    "content-encoding",
    "content-language",
    "expires",
    "x-cos-storage-class",
}


def preserved_metadata(headers):
    result = {}
    for key, value in headers.items():
        lower = key.lower()
        if lower in ("content-type", "cache-control"):
            continue
        if lower in PRESERVED_EXACT_HEADERS or lower.startswith("x-cos-meta-"):
            result[key] = value
    return result


def copy_source_value(host, key):
    # SDK 的 format_path 使用 quote(path, '/-_.~')：斜杠保留，其余字符百分号编码。
    return f"{host}/{quote(key, safe='/-_.~')}"


def list_objects(host, sid, skey, prefix=""):
    keys, marker = [], ""
    while True:
        params = {"max-keys": "1000"}
        if marker:
            params["marker"] = marker
        if prefix:
            params["prefix"] = prefix
        headers = with_auth("get", "", sid, skey, params=params)
        url = f"https://{host}/?{encode_query(params)}"
        req = urllib.request.Request(url, headers=headers)
        with urllib.request.urlopen(req, timeout=30) as r:
            root = xml_root(r.read())
        page = xml_texts(root, "Key")
        keys.extend(page)
        if xml_text(root, "IsTruncated").lower() != "true":
            break
        next_marker = xml_text(root, "NextMarker")
        if next_marker:
            marker = next_marker
        elif page:
            marker = page[-1]
        else:
            break
    return keys


def copy_metadata(host, key, ctype, cache_control, preserved, sid, skey):
    """用 PUT Object - Copy 原地替换元数据；成功响应必须含 ETag。"""
    headers = dict(preserved)
    headers.update({
        "Content-Type": ctype,
        "Cache-Control": cache_control,
        "x-cos-copy-source": copy_source_value(host, key),
        "x-cos-metadata-directive": "Replaced",
    })
    headers = with_auth("put", key, sid, skey, headers=headers)
    req = urllib.request.Request(object_url(host, key), data=b"", method="PUT", headers=headers)
    with urllib.request.urlopen(req, timeout=120) as r:
        body = r.read()
    # Copy 文档明确提醒：HTTP 200 也可能在响应体里携带错误。成功体必须含 ETag。
    root = xml_root(body)
    if not xml_text(root, "ETag"):
        code = xml_text(root, "Code", "Unknown")
        message = xml_text(root, "Message", body[:160].decode("utf-8", "replace"))
        raise RuntimeError(f"copy 返回 200 但没有 ETag：{code} {message}")
    return "copy"


def reput_object(host, key, ctype, cache_control, preserved, sid, skey):
    """GET 原对象后流式 PUT 回原键；仅作为 copy 不可用时的回退。"""
    get_headers = with_auth("get", key, sid, skey)
    # copy 不可用时才走这里。用临时文件而不是内存保存对象，避免个别大图
    # 在 8 线程并发时把内存放大数倍；显式 Content-Length 防止流式上传退成 chunked。
    with tempfile.TemporaryFile() as body:
        with urllib.request.urlopen(
                urllib.request.Request(object_url(host, key), headers=get_headers),
                timeout=120) as r:
            shutil.copyfileobj(r, body, length=1024 * 1024)
        size = body.tell()
        body.seek(0)
        headers = dict(preserved)
        headers.update({
            "Content-Type": ctype,
            "Cache-Control": cache_control,
            "Content-Length": str(size),
        })
        headers = with_auth("put", key, sid, skey, headers=headers)
        req = urllib.request.Request(object_url(host, key), data=body, method="PUT", headers=headers)
        with urllib.request.urlopen(req, timeout=120):
            pass
    return "reput"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--bucket", required=True)
    ap.add_argument("--region", default="ap-beijing")
    ap.add_argument("--prefix", default="", help="只处理这个对象键前缀，如 Java/")
    ap.add_argument("--workers", type=int, default=8)
    ap.add_argument("--retries", type=int, default=2, help="每个对象失败后的额外重试次数（默认 2）")
    ap.add_argument("--limit", type=int, default=0, help="只处理前 N 个列表项，适合小范围试跑")
    ap.add_argument("--dry-run", action="store_true", help="只统计要改多少，不真的改")
    ap.add_argument("--no-verify", action="store_true", help="修改后不再 HEAD 复核最终元数据（不建议）")
    ap.add_argument(
        "--method",
        choices=["auto", "copy", "reput"],
        default="auto",
        help="auto=优先 copy、失败回退重传（默认）；copy=只用 copy；reput=只用 GET→PUT",
    )
    args = ap.parse_args()

    sid = os.environ.get("COS_SECRET_ID", "")
    skey = os.environ.get("COS_SECRET_KEY", "")
    if not sid or not skey:
        sys.exit("错误：请设置 COS_SECRET_ID / COS_SECRET_KEY 环境变量")

    host = f"{args.bucket}.cos.{args.region}.myqcloud.com"
    keys = list_objects(host, sid, skey, args.prefix)
    if args.limit > 0:
        keys = keys[:args.limit]
    print(f"桶内本轮扫描 {len(keys)} 个对象（prefix={args.prefix or '全部'}）")

    def signed_head(key):
        return call_with_retries(
            lambda: head_object(host, key, sid, skey, signed=True, timeout=15),
            attempts=2,
        )

    todo, ok_already, unknown, missing = [], 0, [], 0
    head_failures = []
    for key in keys:
        ext = key.rsplit(".", 1)[-1].lower() if "." in key else ""
        ctype = CONTENT_TYPES.get(ext)
        if ctype is None:
            unknown.append(key)
            continue
        cache_control = asset_cache_control(key)
        try:
            with signed_head(key) as r:
                if (r.headers.get("Content-Type") == ctype
                        and cache_control_equivalent(r.headers.get("Cache-Control"), cache_control)):
                    ok_already += 1
                    continue
                todo.append((key, ctype, cache_control, preserved_metadata(r.headers)))
        except urllib.error.HTTPError as e:
            if e.code == 404:
                missing += 1
            else:
                head_failures.append((key, f"HTTP {e.code}"))
        except Exception as e:
            head_failures.append((key, str(e)[:120]))

    immutable_count = sum(1 for item in todo if item[2] == IMMUTABLE_CACHE_CONTROL)
    stable_count = sum(1 for item in todo if item[2] == STABLE_ASSET_CACHE_CONTROL)
    print(f"已正确 {ok_already}，待修改 {len(todo)}（immutable {immutable_count} / 稳定路径 {stable_count}），"
          f"非图片扩展 {len(unknown)}，列表后消失 {missing}，HEAD 失败 {len(head_failures)}")

    if args.dry_run:
        for k in unknown[:10]:
            print(f"  非图片：{k}")
        for key, err in head_failures[:10]:
            print(f"  HEAD 失败 {key}: {err}")
        sys.exit(1 if head_failures else 0)

    def fix(item):
        key, ctype, cache_control, preserved = item

        def verify_result():
            if args.no_verify:
                return
            with call_with_retries(
                    lambda: head_object(host, key, sid, skey, signed=True, timeout=15),
                    attempts=2) as r:
                actual_type = r.headers.get("Content-Type")
                actual_cache = r.headers.get("Cache-Control")
            if actual_type != ctype or not cache_control_equivalent(actual_cache, cache_control):
                raise RuntimeError(
                    f"修改后复核失败：Content-Type={actual_type!r} Cache-Control={actual_cache!r}")

        def copy_call():
            result = copy_metadata(host, key, ctype, cache_control, preserved, sid, skey)
            verify_result()
            return result

        def reput_call():
            result = reput_object(host, key, ctype, cache_control, preserved, sid, skey)
            verify_result()
            return result

        if args.method == "copy":
            return call_with_retries(copy_call, attempts=args.retries + 1)
        if args.method == "reput":
            return call_with_retries(reput_call, attempts=args.retries + 1)
        try:
            return call_with_retries(copy_call, attempts=args.retries + 1)
        except Exception as copy_error:
            try:
                result = call_with_retries(reput_call, attempts=args.retries + 1)
                print(f"copy 失败已回退重传 {key}: {str(copy_error)[:100]}")
                return result
            except Exception as reput_error:
                raise RuntimeError(
                    f"copy 失败（{str(copy_error)[:100]}）；回退重传也失败（{str(reput_error)[:100]}）"
                ) from reput_error

    done = ok = fail = 0
    copy_count = reput_count = 0
    failures = []

    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        futures = {pool.submit(fix, item): item for item in todo}
        for fut in as_completed(futures):
            item = futures[fut]
            done += 1
            try:
                if fut.result() == "copy":
                    copy_count += 1
                else:
                    reput_count += 1
                ok += 1
            except Exception as e:
                fail += 1
                failures.append((item[0], str(e)[:160]))
            if done % 200 == 0:
                print(f"进度 {done}/{len(todo)} 成功 {ok} 失败 {fail}")

    print(f"\n完成：成功 {ok}（copy {copy_count} / 重传 {reput_count}），失败 {fail}")
    for key, err in failures[:20]:
        print(f"  失败 {key}: {err}")
    for key, err in head_failures[:10]:
        print(f"  HEAD 失败 {key}: {err}")
    sys.exit(1 if failures or head_failures else 0)


if __name__ == "__main__":
    main()
