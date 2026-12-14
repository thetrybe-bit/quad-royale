#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
APP_NAME="QuadRoyale"
EXEC_NAME="QuadRoyaleMac"
APP_BUNDLE="${SCRIPT_DIR}/${APP_NAME}.app"
CONTENTS_DIR="${APP_BUNDLE}/Contents"
MACOS_DIR="${CONTENTS_DIR}/MacOS"
RESOURCES_DIR="${CONTENTS_DIR}/Resources"

echo "[1/4] Building ${EXEC_NAME} (release) with SwiftPM..."
cd "${SCRIPT_DIR}"
swift build -c release

BIN_DIR="$(swift build -c release --show-bin-path)"
BUILT_BIN="${BIN_DIR}/${EXEC_NAME}"
if [[ ! -f "${BUILT_BIN}" ]]; then
  echo "Error: compiled binary not found at ${BUILT_BIN}" >&2
  exit 1
fi

echo "[2/4] Assembling ${APP_BUNDLE}..."
rm -rf "${APP_BUNDLE}"
mkdir -p "${MACOS_DIR}" "${RESOURCES_DIR}"
cp "${BUILT_BIN}" "${MACOS_DIR}/${EXEC_NAME}"
chmod +x "${MACOS_DIR}/${EXEC_NAME}"

ICON_KEY=""
COMMON_ROOT="$(cd "${REPO_ROOT}" && git rev-parse --git-common-dir 2>/dev/null || true)"
ICON_SOURCE=""
for candidate in \
  "${SCRIPT_DIR}/AppIcon.icns" \
  "${REPO_ROOT}/.app-bundle/野狗战争.app/Contents/Resources/AppIcon.icns" \
  "${COMMON_ROOT:+${COMMON_ROOT}/../.app-bundle/野狗战争.app/Contents/Resources/AppIcon.icns}"; do
  if [[ -n "${candidate}" && -f "${candidate}" ]]; then
    ICON_SOURCE="${candidate}"
    break
  fi
done

if [[ -n "${ICON_SOURCE}" ]]; then
  cp "${ICON_SOURCE}" "${RESOURCES_DIR}/AppIcon.icns"
  ICON_KEY=$'  <key>CFBundleIconFile</key>\n  <string>AppIcon</string>'
fi

cat > "${CONTENTS_DIR}/Info.plist" << EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>zh_CN</string>
  <key>CFBundleDisplayName</key>
  <string>野狗战争 · Quad Royale</string>
  <key>CFBundleExecutable</key>
  <string>QuadRoyaleMac</string>
${ICON_KEY}
  <key>CFBundleIdentifier</key>
  <string>com.quadroyale.macos</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>QuadRoyale</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>1.0.0</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>LSMinimumSystemVersion</key>
  <string>13.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsArbitraryLoads</key>
    <true/>
    <key>NSAllowsLocalNetworking</key>
    <true/>
  </dict>
</dict>
</plist>
EOF

echo "[3/4] Copying public/ game assets into Contents/Resources/public..."
if [[ -d "${REPO_ROOT}/public" ]]; then
  cp -R "${REPO_ROOT}/public" "${RESOURCES_DIR}/public"
  for required_asset in "art/loading-splash.jpg" "art/arena-campus.png" "fonts/zcool-kuaile.woff2" "audio/intro/bark.mp3"; do
    if [[ ! -f "${RESOURCES_DIR}/public/${required_asset}" ]]; then
      echo "Warning: expected game asset missing in bundle: public/${required_asset}" >&2
    fi
  done
else
  echo "Warning: ${REPO_ROOT}/public not found; app will use procedural fallback assets." >&2
fi

echo "[4/4] Applying ad-hoc signature (if codesign is available)..."
if command -v codesign >/dev/null 2>&1; then
  codesign --force --deep --sign - "${APP_BUNDLE}" || true
fi

echo ""
echo "Build complete: ${APP_BUNDLE}"
echo "Launch via: open \"${APP_BUNDLE}\""
echo "Or with custom args: \"${MACOS_DIR}/${EXEC_NAME}\" --server 127.0.0.1:3000"
