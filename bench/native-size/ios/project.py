"""Write the XcodeGen spec as JSON, which is a subset of YAML."""

import json
import os
import plistlib
import sys
from pathlib import Path

variant = sys.argv[1]
path = Path(os.environ["NATIVE_SIZE_PROJECT"])
app_id = os.environ.get("IOS_SIZE_BUNDLE_ID", "ai.wisp.nativesize")
app = {
    "type": "application",
    "platform": "iOS",
    "sources": ["Sources"],
    "settings": {
        "base": {
            "PRODUCT_BUNDLE_IDENTIFIER": app_id,
            "MARKETING_VERSION": "1.0",
            "CURRENT_PROJECT_VERSION": "1",
            "GENERATE_INFOPLIST_FILE": "YES",
            "INFOPLIST_KEY_UIApplicationSceneManifest_Generation": "YES",
            "INFOPLIST_KEY_UILaunchScreen_Generation": "YES",
            "SWIFT_VERSION": "5.0",
            "ARCHS": "arm64",
            "TARGETED_DEVICE_FAMILY": "1",
        },
    },
}
project = {
    "name": "NativeSize",
    "options": {"deploymentTarget": {"iOS": "15.0"}},
    "targets": {"NativeSize": app},
    "schemes": {"NativeSize": {"build": {"targets": {"NativeSize": "all"}}}},
}
if variant == "wisp":
    project["packages"] = {"WispKit": {"path": os.environ["NATIVE_SIZE_KIT"]}}
    app["dependencies"] = [{"package": "WispKit"}]
elif variant == "rive":
    project["packages"] = {
        "rive-ios": {"url": "https://github.com/rive-app/rive-ios", "exactVersion": "6.31.0"}
    }
    app["dependencies"] = [{"package": "rive-ios", "product": "RiveRuntime"}]

(path / "project.yml").write_text(json.dumps(project, indent=2))
if team := os.environ.get("IOS_SIZE_TEAM"):
    options = {
        "destination": "export",
        "method": "debugging",
        "thinning": "<thin-for-all-variants>",
        "teamID": team,
        "signingStyle": "manual",
        "signingCertificate": os.environ.get("IOS_SIZE_CERTIFICATE", "Apple Development"),
        "provisioningProfiles": {app_id: os.environ["IOS_SIZE_PROFILE"]},
    }
    with (path / "export.plist").open("wb") as file:
        plistlib.dump(options, file)
