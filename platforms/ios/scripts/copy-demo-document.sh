#!/bin/bash
set -euo pipefail
wisp=$(cd "$(dirname "$0")/../../.." && pwd)
document="$wisp/examples/baby/baby.wisp.json"
if [[ ! -s "$document" ]]; then
    document="$wisp/examples/cookbook/eyes-follow.wisp.json"
fi
output="$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH"
mkdir -p "$output"
cp "$document" "$output/demo.wisp.json"
echo "Bundled $document"
weather="$wisp/examples/proof/weather/weather.wisp.json"
cp "$weather" "$output/weather.wisp.json"
echo "Bundled $weather"
cp "$wisp/examples/ui-kit/toggle.wisp.json" "$output/toggle.wisp.json"
cp "$wisp/examples/mascot/mascot-everywhere.wisp.json" "$output/mascot-everywhere.wisp.json"
cp "$wisp/platforms/ios/Demo/Fixtures/runtime-text.wisp.json" "$output/runtime-text.wisp.json"
cp "$wisp/examples/mascot/mascot.wisp.json" "$output/mascot.wisp.json"
cp "$wisp/examples/onboarding/onboarding.wisp.json" "$output/onboarding.wisp.json"
cp "$wisp/examples/recap/recap.wisp.json" "$output/recap.wisp.json"
