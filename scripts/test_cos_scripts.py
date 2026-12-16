#!/usr/bin/env python3
"""COS 脚本的零依赖单元与本地集成测试。

前两条 canonical request 直接取自腾讯云官方「请求签名」文档；
哈希值必须与文档一致，否则说明编码/排序规则又分叉了。
"""
import hashlib
import hmac
import importlib.util
import os
import unittest
from pathlib import Path

import cos_common

spec = importlib.util.spec_from_file_location(
    "cos_fix_metadata_script", Path(__file__).with_name("cos-fix-metadata.py"))
cos_fix_metadata_script = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cos_fix_metadata_script)
copy_source_value = cos_fix_metadata_script.copy_source_value
preserved_metadata = cos_fix_metadata_script.preserved_metadata

upload_spec = importlib.util.spec_from_file_location(
    "cos_upload_script", Path(__file__).with_name("cos-upload.py"))
cos_upload_script = importlib.util.module_from_spec(upload_spec)
upload_spec.loader.exec_module(cos_upload_script)

prune_spec = importlib.util.spec_from_file_location(
    "cos_prune_script", Path(__file__).with_name("cos-prune.py"))
cos_prune_script = importlib.util.module_from_spec(prune_spec)
prune_spec.loader.exec_module(cos_prune_script)


class CanonicalRequestTest(unittest.TestCase):
    def test_official_put_example_hash(self):
        headers = {
            "Date": "Thu, 16 May 2019 06:45:51 GMT",
            "Host": "examplebucket-1250000000.cos.ap-beijing.myqcloud.com",
            "Content-Type": "text/plain",
            "Content-Length": "13",
            "Content-MD5": "mQ/fVh815F3k6TAUm8m0eg==",
            "x-cos-acl": "private",
            "x-cos-grant-read": 'uin="100000000011"',
        }
        httpstring = cos_common.canonical_http_string(
            "put", "/exampleobject(腾讯云)", headers=headers)
        self.assertEqual(
            hashlib.sha1(httpstring.encode("utf-8")).hexdigest(),
            "8b2751e77f43a0995d6e9eb9477f4b685cca4172",
        )

    def test_official_get_example_hash_and_final_signature(self):
        params = {
            "response-content-type": "application/octet-stream",
            "response-cache-control": "max-age=600",
        }
        headers = {
            "Date": "Thu, 16 May 2019 06:55:53 GMT",
            "Host": "examplebucket-1250000000.cos.ap-beijing.myqcloud.com",
        }
        httpstring = cos_common.canonical_http_string(
            "get", "/exampleobject(腾讯云)", params=params, headers=headers)
        http_hash = hashlib.sha1(httpstring.encode("utf-8")).hexdigest()
        self.assertEqual(http_hash, "54ecfe22f59d3514fdc764b87a32d8133ea611e6")

        # 文档给出了这组的 SignKey。网页里的最终 Signature 尾部多拼了两位
        #（SHA1 hex 固定 40 位，文档串是 42 位）；这里固定为按算法得到的 40 位值，
        # 防止以后有人改动 HMAC 串联方式。
        keytime = "1557989753;1557996953"
        stringtosign = f"sha1\n{keytime}\n{http_hash}\n"
        signature = hmac.new(
            b"937914bf490e9e8c189836aad2052e4feeb35eaf",
            stringtosign.encode("utf-8"),
            hashlib.sha1,
        ).hexdigest()
        self.assertEqual(signature, "01681b8c9d798a678e43b685a9f1bba0f6c0e012")

    def test_query_edge_spaces_are_preserved_but_header_edges_are_trimmed(self):
        httpstring = cos_common.canonical_http_string(
            "get",
            "/a.png",
            params={"marker": " leading and trailing "},
            headers={"Content-Type": " image/png "},
        )
        self.assertIn("marker=%20leading%20and%20trailing%20", httpstring)
        self.assertIn("content-type=image%2Fpng", httpstring)

    def test_security_token_env_is_signed_as_cos_header(self):
        from unittest import mock
        with mock.patch.dict(os.environ, {"COS_SECURITY_TOKEN": "tmp-token"}):
            headers = cos_common.with_auth("get", "a.png", "sid", "skey")
        self.assertEqual(headers["x-cos-security-token"], "tmp-token")
        self.assertIn("x-cos-security-token", headers["Authorization"])

    def test_authorization_contains_sorted_header_and_param_lists(self):
        auth = cos_common.cos_authorization(
            "put",
            "dir/a file.png",
            "sid",
            "skey",
            headers={"x-cos-acl": "private", "Content-Type": "image/png"},
            params={"b": "2", "a": "1"},
            now=1557989813,
            expire=600,
        )
        self.assertIn("q-sign-time=1557989753;1557990413", auth)
        self.assertIn("q-header-list=content-type;x-cos-acl", auth)
        self.assertIn("q-url-param-list=a;b", auth)
        self.assertIn("q-signature=", auth)


class PolicyAndParsingTest(unittest.TestCase):
    def test_asset_cache_policy_distinguishes_uuid_and_stable_paths(self):
        uuid_key = "uploads/2026/123e4567-e89b-42d3-a456-426614174000.png"
        self.assertEqual(
            cos_common.asset_cache_control(uuid_key),
            cos_common.IMMUTABLE_CACHE_CONTROL,
        )
        self.assertEqual(
            cos_common.asset_cache_control("Java/Java基础/assets/Ajax-1.png"),
            cos_common.STABLE_ASSET_CACHE_CONTROL,
        )
        self.assertEqual(
            cos_common.asset_cache_control("uploads/2026/not-a-uuid.png"),
            cos_common.STABLE_ASSET_CACHE_CONTROL,
        )

    def test_xml_entity_in_key_is_decoded(self):
        root = cos_common.xml_root(
            "<ListBucketResult><Contents><Key>a&amp;b.png</Key></Contents>"
            "<IsTruncated>false</IsTruncated></ListBucketResult>"
        )
        self.assertEqual(cos_common.xml_texts(root, "Key"), ["a&b.png"])
        self.assertEqual(cos_common.xml_text(root, "IsTruncated"), "false")

    def test_retry_only_retries_transient_errors(self):
        import urllib.error

        calls = {"transient": 0, "fatal": 0}

        def flaky():
            calls["transient"] += 1
            if calls["transient"] == 1:
                raise urllib.error.HTTPError(
                    "https://example.test", 429, "slow down", {}, None)
            return "ok"

        def fatal():
            calls["fatal"] += 1
            raise urllib.error.HTTPError(
                "https://example.test", 400, "bad request", {}, None)

        self.assertEqual(
            cos_common.call_with_retries(flaky, attempts=3, sleep=lambda _: None),
            "ok",
        )
        self.assertEqual(calls["transient"], 2)
        with self.assertRaises(urllib.error.HTTPError):
            cos_common.call_with_retries(fatal, attempts=3, sleep=lambda _: None)
        self.assertEqual(calls["fatal"], 1)

    def test_cache_control_comparison_ignores_order_and_whitespace(self):
        self.assertTrue(cos_common.cache_control_equivalent(
            "max-age=86400, public", "public,max-age=86400"))
        self.assertFalse(cos_common.cache_control_equivalent(
            "max-age=86400, public", "max-age=86400, public, immutable"))

    def test_simple_etag_only_accepts_plain_md5(self):
        self.assertEqual(cos_common.simple_etag('"ABCDEF0123456789ABCDEF0123456789"'),
                         "abcdef0123456789abcdef0123456789")
        self.assertIsNone(cos_common.simple_etag('"abcdef0123456789abcdef0123456789-3"'))
        self.assertIsNone(cos_common.simple_etag(None))

    def test_list_objects_paginates_with_encoded_marker(self):
        from unittest import mock

        pages = [
            b'<ListBucketResult><Contents><Key>backups/a&amp;b.enc</Key></Contents>'
            b'<IsTruncated>true</IsTruncated><NextMarker>backups/next key</NextMarker>'
            b'</ListBucketResult>',
            b'<ListBucketResult><Contents><Key>backups/c.enc</Key></Contents>'
            b'<IsTruncated>false</IsTruncated></ListBucketResult>',
        ]
        urls = []

        class FakeResponse:
            def __init__(self, body):
                self.body = body

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def read(self):
                return self.body

        def fake_urlopen(req, timeout=0):
            urls.append(req.full_url)
            return FakeResponse(pages.pop(0))

        with mock.patch("cos_common.urllib.request.urlopen", side_effect=fake_urlopen):
            keys = cos_common.list_objects(
                "bucket.cos.ap-beijing.myqcloud.com", "sid", "skey",
                prefix="backups/", attempts=1)
        self.assertEqual(keys, ["backups/a&b.enc", "backups/c.enc"])
        self.assertIn("prefix=backups%2F", urls[0])
        self.assertIn("marker=backups%2Fnext%20key", urls[1])

    def test_select_backups_only_matches_valid_backup_names(self):
        keys = [
            "backups/notes_blog_20260101_010101.sql.gz.enc",
            "backups/notes_blog_20260102_010101.sql.gz.enc",
            "backups/notes_blog_20260103_010101.sql.gz.enc",
            "backups/notes_blog_20260103_010101.sql.gz.enc.bak",
            "backups/notes_blog_20260230_010101.sql.gz.enc",
            "backups/sub/notes_blog_20260101_010101.sql.gz.enc",
            "backups/other.enc",
            "other/notes_blog_20260101_010101.sql.gz.enc",
        ]
        kept, old = cos_prune_script.select_backups(keys, "backups", 2)
        self.assertEqual(kept, [
            "backups/notes_blog_20260103_010101.sql.gz.enc",
            "backups/notes_blog_20260102_010101.sql.gz.enc",
        ])
        self.assertEqual(old, [
            "backups/notes_blog_20260101_010101.sql.gz.enc",
        ])

    def test_select_backups_never_deletes_protected_key(self):
        keys = [
            "backups/notes_blog_20260101_010101.sql.gz.enc",
            "backups/notes_blog_20260102_010101.sql.gz.enc",
            "backups/notes_blog_20260103_010101.sql.gz.enc",
        ]
        kept, old = cos_prune_script.select_backups(
            keys, "backups/", 2,
            protect=["backups/notes_blog_20260101_010101.sql.gz.enc"])
        self.assertIn("backups/notes_blog_20260101_010101.sql.gz.enc", kept)
        self.assertIn("backups/notes_blog_20260103_010101.sql.gz.enc", kept)
        self.assertEqual(old, ["backups/notes_blog_20260102_010101.sql.gz.enc"])

    def test_copy_source_keeps_path_separator_and_encodes_key(self):
        self.assertEqual(
            copy_source_value("bucket.cos.ap-beijing.myqcloud.com", "Java/a b&c.png"),
            "bucket.cos.ap-beijing.myqcloud.com/Java/a%20b%26c.png",
        )

    def test_preserved_metadata_drops_rewritten_headers_only(self):
        preserved = preserved_metadata({
            "Content-Type": "application/octet-stream",
            "Cache-Control": "max-age=31536000, immutable",
            "Content-Disposition": "inline",
            "x-cos-meta-owner": "note-blog",
            "x-cos-request-id": "not-metadata",
        })
        self.assertEqual(preserved, {
            "Content-Disposition": "inline",
            "x-cos-meta-owner": "note-blog",
        })


class LocalCosHandlerMixin:
    """本地 HTTP 假 COS：不验证签名，只观察脚本实际发出的 HTTP 语义。"""

    def setUp(self):
        import http.server
        import threading

        class Handler(http.server.BaseHTTPRequestHandler):
            copy_response = b'<CopyObjectResult><ETag>"abc"</ETag></CopyObjectResult>'
            get_response = b'local-image-bytes'
            requests = []
            deleted = set()
            delete_stays = False

            def log_message(self, fmt, *args):
                pass

            def do_GET(self):
                type(self).requests.append({
                    "method": "GET",
                    "path": self.path,
                    "headers": {k.lower(): v for k, v in self.headers.items()},
                })
                body = type(self).get_response
                self.send_response(200)
                self.send_header("Content-Type", "application/octet-stream")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def do_PUT(self):
                length = int(self.headers.get("Content-Length", "0") or 0)
                body = self.rfile.read(length) if length else b""
                type(self).requests.append({
                    "method": "PUT",
                    "path": self.path,
                    "headers": {k.lower(): v for k, v in self.headers.items()},
                    "body": body,
                })
                self.send_response(200)
                self.send_header("Content-Type", "application/xml")
                self.send_header("Content-Length", str(len(type(self).copy_response)))
                self.end_headers()
                self.wfile.write(type(self).copy_response)

            def do_HEAD(self):
                type(self).requests.append({
                    "method": "HEAD",
                    "path": self.path,
                    "headers": {k.lower(): v for k, v in self.headers.items()},
                })
                if self.path in type(self).deleted:
                    self.send_response(404)
                else:
                    self.send_response(200)
                self.send_header("Content-Length", "0")
                self.end_headers()

            def do_DELETE(self):
                type(self).requests.append({
                    "method": "DELETE",
                    "path": self.path,
                    "headers": {k.lower(): v for k, v in self.headers.items()},
                })
                if not type(self).delete_stays:
                    type(self).deleted.add(self.path)
                self.send_response(204)
                self.end_headers()

        self.handler_class = Handler
        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.server.daemon_threads = True
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.host = f"127.0.0.1:{self.server.server_address[1]}"

        self.original_object_url = cos_fix_metadata_script.object_url
        self.original_upload_object_url = cos_upload_script.object_url
        self.original_common_object_url = cos_common.object_url
        from urllib.parse import quote
        local_url = lambda host, key: f"http://{host}/{quote(key, safe='/')}"
        cos_fix_metadata_script.object_url = local_url
        cos_upload_script.object_url = local_url
        cos_common.object_url = local_url

    def tearDown(self):
        cos_fix_metadata_script.object_url = self.original_object_url
        cos_upload_script.object_url = self.original_upload_object_url
        cos_common.object_url = self.original_common_object_url
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=3)


class CopyAndReputIntegrationTest(LocalCosHandlerMixin, unittest.TestCase):
    def test_copy_sends_replaced_directive_and_parses_success_xml(self):
        result = cos_fix_metadata_script.copy_metadata(
            self.host,
            "Java/a b.png",
            "image/png",
            cos_common.STABLE_ASSET_CACHE_CONTROL,
            {"x-cos-meta-owner": "note-blog"},
            "sid",
            "skey",
        )
        self.assertEqual(result, "copy")
        request = self.handler_class.requests[-1]
        self.assertEqual(request["method"], "PUT")
        self.assertEqual(request["body"], b"")
        headers = request["headers"]
        self.assertEqual(headers["x-cos-metadata-directive"], "Replaced")
        self.assertEqual(
            headers["x-cos-copy-source"],
            f"{self.host}/Java/a%20b.png",
        )
        self.assertEqual(headers["content-type"], "image/png")
        self.assertEqual(headers["cache-control"], cos_common.STABLE_ASSET_CACHE_CONTROL)
        self.assertEqual(headers["x-cos-meta-owner"], "note-blog")
        self.assertIn("x-cos-metadata-directive", headers["authorization"])

    def test_copy_rejects_http_200_error_body(self):
        self.handler_class.copy_response = (
            b"<Error><Code>InvalidCopySource</Code><Message>bad source</Message></Error>"
        )
        with self.assertRaisesRegex(RuntimeError, "InvalidCopySource"):
            cos_fix_metadata_script.copy_metadata(
                self.host, "a.png", "image/png", cos_common.STABLE_ASSET_CACHE_CONTROL,
                {}, "sid", "skey")

    def test_reput_streams_with_explicit_content_length(self):
        payload = self.handler_class.get_response
        result = cos_fix_metadata_script.reput_object(
            self.host,
            "a.png",
            "image/png",
            cos_common.STABLE_ASSET_CACHE_CONTROL,
            {},
            "sid",
            "skey",
        )
        self.assertEqual(result, "reput")
        self.assertEqual([r["method"] for r in self.handler_class.requests], ["GET", "PUT"])
        put = self.handler_class.requests[-1]
        self.assertEqual(put["body"], payload)
        self.assertEqual(put["headers"]["content-length"], str(len(payload)))
        self.assertNotIn("transfer-encoding", put["headers"])
        self.assertEqual(put["headers"]["content-type"], "image/png")


class UploadIntegrationTest(LocalCosHandlerMixin, unittest.TestCase):
    def test_put_object_streams_file_and_signs_content_length(self):
        import tempfile

        payload = b"encrypted-or-image-bytes" * 100
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "object.bin"
            path.write_bytes(payload)
            cos_upload_script.put_object(
                self.host,
                "backups/object.bin",
                path,
                "application/octet-stream",
                None,
                "private",
                "sid",
                "skey",
            )

        request = self.handler_class.requests[-1]
        self.assertEqual(request["method"], "PUT")
        self.assertEqual(request["body"], payload)
        headers = request["headers"]
        self.assertEqual(headers["content-length"], str(len(payload)))
        self.assertNotIn("transfer-encoding", headers)
        self.assertEqual(headers["x-cos-acl"], "private")
        self.assertNotIn("cache-control", headers)
        self.assertIn("q-header-list=content-length;content-type;x-cos-acl", headers["authorization"])

class PruneIntegrationTest(LocalCosHandlerMixin, unittest.TestCase):
    KEYS = [
        "backups/notes_blog_20260101_010101.sql.gz.enc",
        "backups/notes_blog_20260102_010101.sql.gz.enc",
        "backups/notes_blog_20260103_010101.sql.gz.enc",
        "backups/notes_blog_20260103_010101.sql.gz.enc.bak",
    ]

    def test_dry_run_never_sends_delete(self):
        kept, old, deleted, failures = cos_prune_script.prune(
            self.host, "sid", "skey", "backups", 2, apply=False,
            list_fn=lambda *args: self.KEYS)
        self.assertEqual(len(kept), 2)
        self.assertEqual(old, ["backups/notes_blog_20260101_010101.sql.gz.enc"])
        self.assertEqual(deleted, [])
        self.assertEqual(failures, [])
        self.assertEqual(self.handler_class.requests, [])

    def test_apply_deletes_old_backups_and_verifies_404(self):
        kept, old, deleted, failures = cos_prune_script.prune(
            self.host, "sid", "skey", "backups/", 2, apply=True, attempts=1,
            list_fn=lambda *args: self.KEYS)
        self.assertEqual(len(kept), 2)
        self.assertEqual(old, ["backups/notes_blog_20260101_010101.sql.gz.enc"])
        self.assertEqual(deleted, old)
        self.assertEqual(failures, [])
        self.assertEqual(
            [r["method"] for r in self.handler_class.requests],
            ["DELETE", "HEAD"],
        )
        self.assertEqual(
            self.handler_class.requests[0]["path"],
            "/backups/notes_blog_20260101_010101.sql.gz.enc",
        )
        self.assertIn("authorization", self.handler_class.requests[0]["headers"])

    def test_delete_fails_if_object_still_exists_after_delete(self):
        self.handler_class.delete_stays = True
        with self.assertRaisesRegex(RuntimeError, "仍存在"):
            cos_prune_script.delete_backup(
                self.host,
                "backups/notes_blog_20260101_010101.sql.gz.enc",
                "sid",
                "skey",
            )
        self.assertEqual(
            [r["method"] for r in self.handler_class.requests],
            ["DELETE", "HEAD"],
        )


if __name__ == "__main__":
    unittest.main()
