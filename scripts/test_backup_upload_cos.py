#!/usr/bin/env python3
"""backup-upload-cos.sh 的本地行为测试：用假命令观察调用顺序，不触网。"""
import os
import subprocess
import tempfile
import unittest
from pathlib import Path


class BackupUploadCosScriptTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.backup_dir = root / "backups"
        self.backup_dir.mkdir()
        (self.backup_dir / "notes_blog_20260101_010101.sql.gz").write_bytes(b"dump")
        self.conf = root / ".backup-cos.env"
        self.key = root / ".backup-key"
        self.conf.write_text(
            "COS_SECRET_ID=sid\n"
            "COS_SECRET_KEY=skey\n"
            "COS_BUCKET=bucket\n"
            "COS_BACKUP_PREFIX=backups/\n",
            encoding="utf-8",
        )
        self.key.write_text("secret-key\n", encoding="utf-8")
        self.conf.chmod(0o600)
        self.key.chmod(0o600)
        self.bin_dir = root / "bin"
        self.bin_dir.mkdir()
        self.log = root / "calls.log"
        self.log.write_text("", encoding="utf-8")
        self.curl_sequence = root / "curl-codes.txt"
        self._write_fakes()

    def tearDown(self):
        self.tmp.cleanup()

    def _write_fakes(self):
        def executable(name, body):
            path = self.bin_dir / name
            path.write_text("#!/bin/sh\n" + body, encoding="utf-8")
            path.chmod(0o755)

        executable("python3", 'printf "python %s\\n" "$*" >> "$FAKE_LOG"\nexit "${FAKE_PYTHON_EXIT:-0}"\n')
        executable("sleep", 'printf "sleep %s\\n" "$*" >> "$FAKE_LOG"\n')
        executable("openssl", '''
printf "openssl %s\\n" "$*" >> "$FAKE_LOG"
out=""
while [ "$#" -gt 0 ]; do
  if [ "$1" = "-out" ]; then
    shift
    out="$1"
  fi
  shift
done
[ -n "$out" ] && printf "encrypted" > "$out"
''')
        executable("curl", '''
printf "curl\\n" >> "$FAKE_LOG"
seq="${FAKE_CURL_SEQUENCE:-}"
if [ -n "$seq" ] && [ -s "$seq" ]; then
  first=$(head -n 1 "$seq")
  tail -n +2 "$seq" > "$seq.tmp"
  mv "$seq.tmp" "$seq"
  printf "%s" "$first"
else
  printf "%s" "${FAKE_CURL_CODE:-403}"
fi
''')

    def run_script(self, extra_env=None, curl_codes=None):
        if curl_codes is not None:
            self.curl_sequence.write_text("\n".join(curl_codes) + "\n", encoding="utf-8")
        env = dict(os.environ)
        env.pop("COS_BACKUP_KEEP", None)
        env.update({
            "PATH": f"{self.bin_dir}:{env.get('PATH', '')}",
            "COS_BACKUP_ENV": str(self.conf),
            "COS_BACKUP_KEY": str(self.key),
            "BACKUP_DIR": str(self.backup_dir),
            "FAKE_LOG": str(self.log),
            "FAKE_CURL_SEQUENCE": str(self.curl_sequence),
        })
        env.update(extra_env or {})
        script = Path(__file__).with_name("backup-upload-cos.sh")
        return subprocess.run(
            ["sh", str(script)],
            env=env,
            text=True,
            capture_output=True,
        )

    def test_rejects_world_readable_config_before_running_commands(self):
        self.conf.chmod(0o644)
        result = self.run_script()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("权限过宽", result.stdout + result.stderr)
        self.assertEqual(self.log.read_text(encoding="utf-8"), "")

    def test_rejects_empty_key(self):
        self.key.write_text("", encoding="utf-8")
        result = self.run_script()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("加密密钥为空", result.stdout + result.stderr)
        self.assertEqual(self.log.read_text(encoding="utf-8"), "")

    def test_rejects_non_positive_remote_keep(self):
        self.conf.write_text(
            self.conf.read_text(encoding="utf-8") + "COS_BACKUP_KEEP=0\n",
            encoding="utf-8",
        )
        result = self.run_script()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("至少为 1", result.stdout + result.stderr)

    def test_retries_anonymous_check_until_403_and_skips_prune_without_keep(self):
        result = self.run_script(curl_codes=["000", "000", "403"])
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        calls = self.log.read_text(encoding="utf-8")
        self.assertEqual(calls.count("curl\n"), 3)
        self.assertEqual(calls.count("sleep 2\n"), 2)
        self.assertEqual(calls.count("python "), 1)
        self.assertIn("cos-upload.py", calls)
        self.assertNotIn("cos-prune.py", calls)
        self.assertIn("未设置 COS_BACKUP_KEEP", result.stdout)

    def test_fails_closed_after_three_anonymous_check_timeouts(self):
        result = self.run_script(curl_codes=["000", "000", "000"])
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("连续 3 次网络失败", result.stdout + result.stderr)
        calls = self.log.read_text(encoding="utf-8")
        self.assertEqual(calls.count("curl\n"), 3)
        self.assertEqual(calls.count("sleep 2\n"), 2)
        self.assertNotIn("cos-prune.py", calls)

    def test_calls_cos_prune_with_apply_when_keep_is_configured(self):
        self.conf.write_text(
            self.conf.read_text(encoding="utf-8") + "COS_BACKUP_KEEP=2\n",
            encoding="utf-8",
        )
        result = self.run_script(curl_codes=["403"])
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        calls = self.log.read_text(encoding="utf-8")
        self.assertIn("cos-prune.py", calls)
        self.assertIn(
            "--keep 2 --protect backups/notes_blog_20260101_010101.sql.gz.enc --apply",
            calls,
        )


if __name__ == "__main__":
    unittest.main()
