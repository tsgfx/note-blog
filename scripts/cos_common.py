#!/usr/bin/env python3
"""腾讯云 COS XML API 的零依赖共享工具。

这里只放 COS 运维脚本共同需要的窄功能：签名、对象列表/删除、URL/XML 处理、
重试、图片 Content-Type 与缓存策略。签名规则按腾讯云官方文档与
cos-python-sdk-v5 的 filter_headers 实现收敛：
- 只签常见元数据头与 x-cos-/x-ci- 头，Authorization 永不参与签名
- header/query 的 key 与 value 都按 RFC 3986 非保留字符外百分号编码
- UriPathname 使用未编码的原始路径（官方文档示例如此）
"""
import hashlib
import hmac
import os
import re
import time
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path
from urllib.parse import quote

CONTENT_TYPES = {
    "png": "image/png",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "gif": "image/gif",
    "webp": "image/webp",
    "svg": "image/svg+xml",
}

# 新上传图片是 uploads/YYYY/<uuid>.<ext>：后端每次上传都会生成新 UUID，
# 同地址内容不会变，可以一年 immutable。迁移旧图沿用 Obsidian 的标题式稳定路径，
# 同名换图是合法操作，不能 immutable；与后端 /api/assets/** 的一天缓存保持一致。
IMMUTABLE_CACHE_CONTROL = "max-age=31536000, immutable"
STABLE_ASSET_CACHE_CONTROL = "max-age=86400, public"
UUID_ASSET_KEY = re.compile(
    r"(^|/)uploads/\d{4}/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-"
    r"[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\.[^./]+$"
)

# 以 cos-python-sdk-v5 filter_headers 的白名单为基础，额外保留 date：
# 腾讯云官方签名示例显式签了 date。没传的头不参与签名；传了的可签头
# 都进 canonical headers，尤其是 x-cos-*，避免自定义指令游离在签名外。
SIGNABLE_HEADERS = {
    "cache-control",
    "content-disposition",
    "content-encoding",
    "content-type",
    "content-md5",
    "content-length",
    "date",
    "expect",
    "expires",
    "host",
    "if-match",
    "if-modified-since",
    "if-none-match",
    "if-unmodified-since",
    "origin",
    "range",
    "transfer-encoding",
    "pic-operations",
}

RETRIABLE_HTTP_CODES = {408, 409, 425, 429, 500, 502, 503, 504}
_SIMPLE_ETAG = re.compile(r"^[0-9a-fA-F]{32}$")


def asset_cache_control(key):
    """按对象键稳定性选择缓存策略。"""
    if UUID_ASSET_KEY.search(key):
        return IMMUTABLE_CACHE_CONTROL
    return STABLE_ASSET_CACHE_CONTROL


def _quote_part(value):
    # COS 官方 SDK 使用 quote(..., '-_.~')：空格必须 %20，不能按表单编码成 +
    return quote(str(value), safe="-_.~")


def _canonical_pairs(mapping, strip_values=False):
    pairs = []
    for key, value in (mapping or {}).items():
        if value is None:
            continue
        text = str(value)
        if strip_values:
            text = text.strip()
        pairs.append((_quote_part(key).lower(), _quote_part(text)))
    pairs.sort()
    joined = "&".join(f"{key}={value}" for key, value in pairs)
    names = ";".join(key for key, _ in pairs)
    return joined, names


def signable_headers(headers):
    """筛出可参与 COS 签名的请求头；Authorization 不算请求签名材料。"""
    result = {}
    for key, value in (headers or {}).items():
        lower = key.lower()
        if lower in SIGNABLE_HEADERS or lower.startswith("x-cos-") or lower.startswith("x-ci-"):
            result[key] = value
    return result


def normalize_path(path):
    if not path:
        return "/"
    return path if path.startswith("/") else "/" + path


def canonical_http_string(method, path, params=None, headers=None):
    """生成官方文档里的 HttpString；path 必须传未编码原始路径。"""
    param_string, _ = _canonical_pairs(params)
    header_string, _ = _canonical_pairs(signable_headers(headers), strip_values=True)
    return f"{method.lower()}\n{normalize_path(path)}\n{param_string}\n{header_string}\n"


def cos_authorization(method, path, secret_id, secret_key, headers=None, params=None,
                      now=None, expire=600):
    """生成 COS XML API Authorization。

    now/expire 只为了让测试能固定时间；业务调用不传 now。
    """
    start = int(time.time()) if now is None else int(now)
    keytime = f"{start - 60};{start + expire}"
    signkey = hmac.new(secret_key.encode(), keytime.encode(), hashlib.sha1).hexdigest()
    httpstring = canonical_http_string(method, path, params=params, headers=headers)
    http_hash = hashlib.sha1(httpstring.encode("utf-8")).hexdigest()
    stringtosign = f"sha1\n{keytime}\n{http_hash}\n"
    signature = hmac.new(signkey.encode(), stringtosign.encode(), hashlib.sha1).hexdigest()
    _, header_list = _canonical_pairs(signable_headers(headers), strip_values=True)
    _, param_list = _canonical_pairs(params)
    return ("q-sign-algorithm=sha1&q-ak=" + secret_id +
            "&q-sign-time=" + keytime + "&q-key-time=" + keytime +
            "&q-header-list=" + header_list + "&q-url-param-list=" + param_list +
            "&q-signature=" + signature)


def with_auth(method, key, secret_id, secret_key, headers=None, params=None):
    """返回加了 Authorization 的请求头；签名材料不包含 Authorization 本身。"""
    result = dict(headers or {})
    token = os.environ.get("COS_SECURITY_TOKEN", "").strip()
    if token and not any(k.lower() == "x-cos-security-token" for k in result):
        result["x-cos-security-token"] = token
    path = normalize_path(key)
    result["Authorization"] = cos_authorization(
        method, path, secret_id, secret_key, headers=result, params=params)
    return result


def object_url(host, key):
    """对象 URL。路径分隔符保留，中文与空格等字符百分号编码。"""
    return f"https://{host}/{quote(key, safe='/')}"


def encode_query(params):
    """按 COS 规范编码 query；返回串可直接拼进 URL。"""
    pairs = []
    for key, value in sorted((params or {}).items()):
        pairs.append(f"{quote(str(key), safe='-_.~')}={quote(str(value), safe='-_.~')}")
    return "&".join(pairs)


def md5_file(path, chunk_size=1024 * 1024):
    digest = hashlib.md5()
    with Path(path).open("rb") as f:
        while True:
            chunk = f.read(chunk_size)
            if not chunk:
                break
            digest.update(chunk)
    return digest.hexdigest()


def cache_control_equivalent(left, right):
    """Cache-Control 是指令集合：逗号顺序与空白不影响语义。"""
    def directives(value):
        if not value:
            return frozenset()
        return frozenset(part.strip().lower() for part in value.split(",") if part.strip())
    return directives(left) == directives(right)


def simple_etag(value):
    """简单 PUT 对象的 ETag 是内容 MD5；分块上传的 ETag 带 '-'，不可直接比对。"""
    if not value:
        return None
    etag = value.strip().strip('"').lower()
    return etag if _SIMPLE_ETAG.fullmatch(etag) else None


def xml_root(body):
    if isinstance(body, bytes):
        return ET.fromstring(body)
    return ET.fromstring(body.encode("utf-8"))


def xml_texts(root, name):
    """按本地名取 XML 文本，兼容有无 namespace；XML 实体由 ElementTree 自动解码。"""
    values = []
    for elem in root.iter():
        if elem.tag.rsplit("}", 1)[-1] == name:
            values.append(elem.text or "")
    return values


def xml_text(root, name, default=""):
    values = xml_texts(root, name)
    return values[0] if values else default


def is_retryable_error(exc):
    if isinstance(exc, urllib.error.HTTPError):
        return exc.code in RETRIABLE_HTTP_CODES
    return isinstance(exc, (urllib.error.URLError, TimeoutError, ConnectionError))


def call_with_retries(func, attempts=3, base_delay=0.5, sleep=time.sleep):
    """执行 func；只对限流/5xx/网络错误做指数退避，4xx 业务错误立即失败。"""
    attempts = max(1, attempts)
    for attempt in range(attempts):
        try:
            return func()
        except Exception as exc:
            # HTTPError 本身也是一个响应对象；不重试/重试前都必须关掉，
            # 否则连接会等垃圾回收，Python 3.14 会直接给 ResourceWarning。
            if isinstance(exc, urllib.error.HTTPError):
                exc.close()
            if attempt == attempts - 1 or not is_retryable_error(exc):
                raise
            sleep(base_delay * (2 ** attempt))
    raise RuntimeError("unreachable")


def head_object(host, key, secret_id=None, secret_key=None, signed=True, timeout=15):
    """HEAD 对象并返回响应上下文管理器。默认签名，兼容公有读与私有对象。"""
    headers = {}
    if signed:
        headers = with_auth("head", key, secret_id, secret_key)
    req = urllib.request.Request(object_url(host, key), method="HEAD", headers=headers)
    return urllib.request.urlopen(req, timeout=timeout)


def list_objects(host, secret_id, secret_key, prefix="", timeout=30, attempts=3):
    """分页列出指定前缀下的全部对象键；遇到异常分页宁可失败也不静默截断。"""
    keys, marker = [], ""

    def fetch_page():
        params = {"max-keys": "1000"}
        if marker:
            params["marker"] = marker
        if prefix:
            params["prefix"] = prefix
        headers = with_auth("get", "", secret_id, secret_key, params=params)
        url = f"https://{host}/?{encode_query(params)}"
        req = urllib.request.Request(url, headers=headers)
        with urllib.request.urlopen(req, timeout=timeout) as response:
            return response.read()

    while True:
        root = xml_root(call_with_retries(fetch_page, attempts=attempts))
        page = xml_texts(root, "Key")
        keys.extend(page)
        if xml_text(root, "IsTruncated").lower() != "true":
            break
        next_marker = xml_text(root, "NextMarker")
        if not next_marker:
            next_marker = page[-1] if page else ""
        if not next_marker:
            raise RuntimeError("COS 列表响应 IsTruncated=true 但没有可继续的 marker")
        marker = next_marker
    return keys


def delete_object(host, key, secret_id, secret_key, timeout=30):
    """删除一个对象；成功返回时服务端已确认删除（200/204）。"""
    headers = with_auth("delete", key, secret_id, secret_key)
    req = urllib.request.Request(object_url(host, key), method="DELETE", headers=headers)
    with urllib.request.urlopen(req, timeout=timeout) as response:
        if response.status not in (200, 204):
            raise RuntimeError(f"删除 {key} 返回异常状态 HTTP {response.status}")
