#!/usr/bin/env bash
# Run on Linux after electron-builder --linux dir --x64 from the release tag.
set -euo pipefail
bundle=$(realpath -m "$4")
unpacked=$(realpath "$1")
icon=$(realpath "$2")
version=$3
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
test -x "$unpacked/rakazo"
test -s "$unpacked/resources/app.asar"
app=ai.saddletree.Stirrup
runtime=25.08
base=$(flatpak info --user --arch=x86_64 --show-location "org.electronjs.Electron2.BaseApp//$runtime")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"
mkdir -p build/files
cp -a "$base/files/." build/files/
mkdir -p build/files/lib/stirrup
cp -a "$unpacked/." build/files/lib/stirrup/
test -x build/files/bin/zypak-wrapper.sh
install -Dm644 "$icon" "build/files/share/icons/hicolor/512x512/apps/$app.png"
mkdir -p build/files/share/applications
cat > "build/files/share/applications/$app.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Stirrup
Comment=AI workspace
Exec=stirrup
Icon=$app
Categories=Office;
Terminal=false
EOF
cat > build/files/bin/stirrup <<'EOF'
#!/bin/sh
export RAKAZO_DISABLE_AUTO_UPDATE=1
exec zypak-wrapper /app/lib/stirrup/rakazo "$@"
EOF
chmod 755 build/files/bin/stirrup
cat > build/metadata <<EOF
[Application]
name=$app
runtime=org.freedesktop.Platform/x86_64/$runtime
sdk=org.freedesktop.Sdk/x86_64/$runtime
EOF
flatpak build-finish --command=stirrup --share=ipc --share=network --socket=wayland --socket=fallback-x11 --socket=pulseaudio --device=dri build
# The bundled project icon also validates in namespace-restricted build containers.
export_args=()
if [[ ${FLATPAK_BUILD_CONTAINER:-0} == 1 ]]; then export_args+=(--disable-sandbox); fi
flatpak build-export "${export_args[@]}" --arch=x86_64 --subject="Stirrup $version" repo build stable
flatpak build-bundle --arch=x86_64 --runtime-repo=https://flathub.org/repo/flathub.flatpakrepo repo "$bundle" "$app" stable
