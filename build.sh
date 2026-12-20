#!/bin/bash
set -eu
cd "$(dirname "$0")"
app="build/TEMPU.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources/Web"
clang++ -std=c++17 -fobjc-arc -mmacosx-version-min=14.0 -O3 -c Voice/Vocal.mm -o build/Vocal.o
swiftc -import-objc-header Voice/Vocal.h build/Vocal.o -lc++ -target "$(uname -m)-apple-macosx14.0" -O -swift-version 5 Studio/*.swift -o "$app/Contents/MacOS/TEMPU"
cp Web/* "$app/Contents/Resources/Web/"
cp Studio/*.command separate.py listen.py taste.py studio_link.py "$app/Contents/Resources/"
cp Info.plist "$app/Contents/"
swift icon.swift
iconutil -c icns build/TEMPU.iconset -o "$app/Contents/Resources/TEMPU.icns"
codesign --force --sign - "$app"
codesign --verify --strict "$app"
