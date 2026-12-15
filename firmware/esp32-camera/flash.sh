#!/usr/bin/env bash
# usage: ./flash.sh cam02 leftpie 20000
set -e
CAM=$1; POS=$2; OFF=$3
sed -i -E "s/(CAM_ID\s*=\s*)\"[^\"]*\"/\1\"$CAM\"/" src/main.cpp
sed -i -E "s/(SOURCE_HINT\s*=\s*)\"[^\"]*\"/\1\"$POS\"/" src/main.cpp
sed -i -E "s/(CAPTURE_OFFSET_MS\s*=\s*)[0-9]+/\1$OFF/" src/main.cpp
grep -nE "CAM_ID|SOURCE_HINT|CAPTURE_OFFSET_MS" src/main.cpp | head -3
pio run -t upload && pio device monitor -b 115200
