#!/bin/sh
# 让本仓库使用 .githooks/ 下的钩子（每个 clone 执行一次）
set -eu
cd "$(dirname "$0")/.."
git config core.hooksPath .githooks
echo "已启用 .githooks（pre-commit 会检查暂存的前端文件是否通过 Prettier）"
