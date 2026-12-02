#!/usr/bin/env bash
# 隐私泄露扫描: 推送前必跑, 任何命中以非零退出。
# 禁止模式来自仓库根目录的 .privacy-local.txt(仅存在于本地, 永不入库; 缺省时跳过)。
# 引擎本身不含任何真实隐私值, 可安全提交。
# 用法: bash scripts/privacy-scan.sh [--since <已发布基线提交>]
set -u
cd "$(dirname "$0")/.."
fail=0
metadata_base=""
if [ "$#" -ne 0 ]; then
  if [ "$#" -ne 2 ] || [ "$1" != "--since" ]; then
    echo "Usage: bash scripts/privacy-scan.sh [--since <published-baseline>]"
    exit 2
  fi
  metadata_base=$(git rev-parse --verify "$2^{commit}") || exit 2
fi

# 1) 本地禁止清单(姓名/账号/密码/订阅标识等, 一行一条)
# .mimosa/ 是安全插件的本地报告目录(已 gitignore, 永不入库), 内含本机临时路径,
# 扫描时排除, 否则每次都会把自己的报告当泄露。
if [ -f .privacy-local.txt ]; then
  while IFS= read -r pat; do
    [ -z "$pat" ] && continue
    case "$pat" in \#*) continue ;; esac
    hits=$(grep -rniF -e "$pat" --exclude-dir=.git --exclude-dir=.mimosa --exclude-dir=.validation --exclude=.privacy-local.txt --exclude=privacy-scan.sh . || true)
    if [ -n "$hits" ]; then
      echo "[LEAK] 命中本地禁止清单: $pat"
      echo "$hits"
      fail=1
    fi
  done < .privacy-local.txt
else
  echo "[WARN] 无 .privacy-local.txt, 跳过个人标识检查(该文件仅本地创建, 已被 .gitignore 排除)"
fi

# 2) 邮箱白名单: 仅允许 GitHub noreply 地址
emails=$(grep -rhoE '\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b' . --exclude-dir=.git --exclude-dir=.mimosa --exclude-dir=.validation --exclude=.privacy-local.txt --exclude=privacy-scan.sh | sort -u)
while IFS= read -r e; do
  [ -z "$e" ] && continue
  case "$e" in
    *users.noreply.github.com) ;;
    *) echo "[LEAK] 非白名单邮箱: $e"; fail=1 ;;
  esac
done <<< "$emails"

# 3) IPv4 白名单: 仅保留段与公共 DNS
ips=$(grep -rhoE '\b([0-9]{1,3}\.){3}[0-9]{1,3}\b' . --exclude-dir=.git --exclude-dir=.mimosa --exclude-dir=.validation --exclude=.privacy-local.txt | sort -u)
while IFS= read -r ip; do
  [ -z "$ip" ] && continue
  if ! awk -F. '{ for (octet = 1; octet <= 4; octet++) if ($octet > 255) exit 1 }' <<< "$ip"; then
    continue
  fi
  case "$ip" in
    0.0.0.0|127.*|10.*|192.168.*|198.18.*|198.19.*|1.1.1.1|8.8.8.8|223.5.5.5|119.29.29.29|1.12.12.12|160.79.104.0) ;;
    169.254.*) ;;                                   # 链路本地
    100.6[4-9].*|100.[7-9][0-9].*|100.1[0-1][0-9].*|100.12[0-7].*) ;;  # 100.64/10 CGNAT
    192.0.2.*|198.51.100.*|203.0.113.*) ;;
    172.1[6-9].*|172.2*|172.3[01].*) ;;
    *) echo "[LEAK] 非白名单 IP: $ip"; fail=1 ;;
  esac
done <<< "$ips"

# 4) git 元数据: 默认检查所有历史；指定已发布基线时检查本次新增提交
if [ -n "$metadata_base" ]; then
  bad_meta=$(git log "$metadata_base..HEAD" --format='%ae%n%ce' | grep -v 'users.noreply.github.com' || true)
else
  bad_meta=$(git log --all --format='%ae%n%ce' | grep -v 'users.noreply.github.com' || true)
fi
if [ -n "$bad_meta" ]; then
  echo "[LEAK] git 元数据含非 noreply 邮箱:"
  echo "$bad_meta"
  fail=1
fi

if [ "$fail" -eq 0 ]; then
  echo "[OK] 隐私扫描通过"
else
  echo "[FAIL] 存在泄露风险, 禁止推送"
fi
exit $fail
