#!/usr/bin/env bash
# install-desktop.sh
# Install Bidder binary + desktop entry for your app launcher
# Run from the repo root AFTER 'npm run tauri:build'
#
# Usage: bash install-desktop.sh

set -euo pipefail

BINARY="src-tauri/target/release/bidder"
WRAPPER="bidder.sh"
ICON_SRC="src-tauri/icons/icon.png"
BIN_DEST="$HOME/.local/bin/bidder"
WRAPPER_DEST="$HOME/.local/bin/bidder.sh"
ICON_DEST="$HOME/.local/share/icons/bidder.png"
DESKTOP_DEST="$HOME/.local/share/applications/bidder.desktop"

echo "==> Checking for built binary..."
if [ ! -f "$BINARY" ]; then
    echo "ERROR: Binary not found at $BINARY"
    echo "Run 'npm run tauri:build' first."
    exit 1
fi

echo "==> Installing binary to $BIN_DEST"
mkdir -p "$HOME/.local/bin"
cp "$BINARY" "$BIN_DEST"
chmod +x "$BIN_DEST"

echo "==> Installing launch wrapper to $WRAPPER_DEST"
cp "$WRAPPER" "$WRAPPER_DEST"
chmod +x "$WRAPPER_DEST"

echo "==> Installing icon to $ICON_DEST"
if [ -f "$ICON_SRC" ]; then
    mkdir -p "$HOME/.local/share/icons"
    cp "$ICON_SRC" "$ICON_DEST"
fi

echo "==> Creating desktop entry at $DESKTOP_DEST"
mkdir -p "$HOME/.local/share/applications"
cat > "$DESKTOP_DEST" << EOF
[Desktop Entry]
Type=Application
Name=Bidder
Comment=Construction & Remodel Estimating Tool
Exec=$WRAPPER_DEST
Icon=bidder
Terminal=false
Categories=Office;ProjectManagement;
StartupWMClass=bidder
EOF

echo ""
echo "✔ Done! Bidder is installed."
echo ""
echo "Next steps:"
echo "  1. Log out and back in (or run: update-desktop-database ~/.local/share/applications 2>/dev/null)"
echo "  2. Look for 'Bidder' in your app launcher"
echo ""
echo "To uninstall (run both commands):"
echo "  rm -f $BIN_DEST $ICON_DEST $DESKTOP_DEST $WRAPPER_DEST"
echo ""
echo "To run from terminal directly (avoids GPU crash on Wayland):"
echo "  $WRAPPER_DEST"
