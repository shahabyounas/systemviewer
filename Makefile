APP := dist/System Viewer.app
CONTENTS := $(APP)/Contents
export MACOSX_DEPLOYMENT_TARGET := 13.0

.PHONY: build run browser test
build: target/Viewer.icns
	cargo build --release --locked
	mkdir -p "$(CONTENTS)/MacOS" "$(CONTENTS)/Resources/ui"
	swiftc -O -import-objc-header macos/Bridge.h macos/main.swift macos/Devices.swift macos/Inventory.swift macos/Activity.swift macos/WebServer.swift target/release/libsystem_viewer.a -o "$(CONTENTS)/MacOS/SystemViewer"
	cp macos/Info.plist "$(CONTENTS)/"
	cp target/Viewer.icns "$(CONTENTS)/Resources/"
	cp ui/* "$(CONTENTS)/Resources/ui/"
	codesign --force --sign - "$(APP)"

target/Viewer.icns: macos/icon.swift
	mkdir -p target/Viewer.iconset
	swiftc macos/icon.swift -o target/make-icon && target/make-icon
	iconutil -c icns target/Viewer.iconset

run: build
	open "$(APP)"

# Serve the dashboard to this Mac's browser, without the app window. Ctrl-C stops it.
browser: build
	"$(CONTENTS)/MacOS/SystemViewer" --browser

test:
	cargo test --locked
	node --test tests/*.test.mjs
	swiftc -import-objc-header macos/Bridge.h macos/Activity.swift tests/activity/main.swift -o target/activity-tests
	target/activity-tests
	swiftc macos/WebServer.swift tests/web/main.swift -o target/web-tests
	target/web-tests
