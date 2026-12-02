#!/bin/bash
set -euo pipefail

# 从 assets/*.svg 生成各平台品牌图标。
# 依赖：ImageMagick（magick）、librsvg（rsvg-convert）。
# 用法：assets/generate-icon.sh [--skip-tauri]

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
WEB_PUBLIC="${ROOT_DIR}/apps/web/public"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "${TMP_DIR}"' EXIT

for command_name in magick rsvg-convert; do
  if ! command -v "${command_name}" >/dev/null 2>&1; then
    printf '缺少依赖：%s\n' "${command_name}" >&2
    exit 1
  fi
done

render() {
  local input="$1"
  local output="$2"
  local size="$3"
  rsvg-convert -w "${size}" -h "${size}" "${input}" -o "${output}"
}

mkdir -p "${WEB_PUBLIC}"

# 可复用的品牌源文件与文档图标。
render "${SCRIPT_DIR}/logo.svg" "${SCRIPT_DIR}/logo.png" 1024
render "${SCRIPT_DIR}/logo-dark.svg" "${SCRIPT_DIR}/logo-dark.png" 1024

# Web：界面备用图、浏览器 favicon、PWA 与 Apple 触控图标。
render "${SCRIPT_DIR}/logo.svg" "${ROOT_DIR}/apps/web/src/assets/logo.png" 512
render "${SCRIPT_DIR}/logo-dark.svg" "${ROOT_DIR}/apps/web/src/assets/logo-dark.png" 512
cp "${SCRIPT_DIR}/logo.svg" "${WEB_PUBLIC}/favicon.svg"
render "${SCRIPT_DIR}/logo.svg" "${WEB_PUBLIC}/favicon-32.png" 32
render "${SCRIPT_DIR}/logo.svg" "${TMP_DIR}/favicon-16.png" 16
render "${SCRIPT_DIR}/logo.svg" "${TMP_DIR}/favicon-48.png" 48
magick \
  "${TMP_DIR}/favicon-16.png" \
  "${WEB_PUBLIC}/favicon-32.png" \
  "${TMP_DIR}/favicon-48.png" \
  "${WEB_PUBLIC}/favicon.ico"
render "${SCRIPT_DIR}/app-icon.svg" "${WEB_PUBLIC}/apple-touch-icon.png" 180
render "${SCRIPT_DIR}/app-icon.svg" "${WEB_PUBLIC}/icon-192.png" 192
render "${SCRIPT_DIR}/app-icon.svg" "${WEB_PUBLIC}/icon-512.png" 512

# Expo：完整图标、自适应前景与启动页共用同一个 Z 节点图形。
render "${SCRIPT_DIR}/app-icon.svg" "${ROOT_DIR}/apps/mobile/assets/icon.png" 1024
render "${SCRIPT_DIR}/adaptive-icon.svg" "${ROOT_DIR}/apps/mobile/assets/adaptive-icon.png" 1024
render "${SCRIPT_DIR}/splash.svg" "${ROOT_DIR}/apps/mobile/assets/splash.png" 1024

# Tauri：桌面、iOS 与 Android 图标由同一份 manifest 派生。
render "${SCRIPT_DIR}/adaptive-icon.svg" "${SCRIPT_DIR}/adaptive-icon.png" 1024
render "${SCRIPT_DIR}/logo.svg" "${ROOT_DIR}/apps/tauri/app-icon.png" 1024
# macOS Dock 使用独立留白，避免图标视觉尺寸大于其他应用。
render "${SCRIPT_DIR}/macos-icon.svg" "${TMP_DIR}/macos-icon.png" 1024
magick -size 1024x1024 'xc:#8B9A7D' "${SCRIPT_DIR}/app-icon-background.png"

if [[ "${1:-}" != "--skip-tauri" ]]; then
  TAURI_CLI="${ROOT_DIR}/apps/tauri/node_modules/.bin/tauri"
  if [[ -x "${TAURI_CLI}" ]]; then
    MACOS_ICON_DIR="${TMP_DIR}/macos-icons"
    (cd "${ROOT_DIR}/apps/tauri" && "${TAURI_CLI}" icon ../../assets/tauri-icons.json)
    (cd "${ROOT_DIR}/apps/tauri" && "${TAURI_CLI}" icon "${TMP_DIR}/macos-icon.png" --output "${MACOS_ICON_DIR}")
    cp "${MACOS_ICON_DIR}/icon.icns" "${ROOT_DIR}/apps/tauri/src-tauri/icons/icon.icns"
  else
    printf '未安装 Tauri CLI，已跳过桌面端图标生成。\n' >&2
  fi
fi

printf 'Zen Send 品牌图标已生成。\n'
