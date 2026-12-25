# Maintaining opuslib

> Internal maintainer documentation. **Not published to npm** (excluded via `.npmignore`).
> User-facing docs live in `README.md`; contributor docs in `CONTRIBUTING.md`.

## What this project is

`opuslib` is an [Expo module](https://docs.expo.dev/modules/) that provides
real-time microphone capture and [Opus](https://opus-codec.org/) 1.6 audio
encoding for React Native and Expo apps on iOS and Android.

The defining characteristic of this package is that it **vendors the full Opus
1.6 C source tree** (`opus-1.6.1/`) and **compiles it from source at install /
build time** on each platform. There is no precompiled binary and no runtime
dependency on a system Opus library: the consuming app builds Opus as a static
library as part of its native build.

- **iOS:** the CocoaPods `prepare_command` in `ios/Opuslib.podspec` runs CMake
  against `opus-1.6.1/`, builds `Opus.xcframework` (`iphoneos` arm64 +
  `iphonesimulator` arm64/x86_64) into `ios/opus-build/`, and links it
  statically. Audio is captured with `AVAudioEngine` at 48 kHz and resampled.
- **Android:** `android/build.gradle` drives a CMake build
  (`android/src/main/cpp/CMakeLists.txt`) that compiles Opus via the NDK for
  `arm64-v8a`, `armeabi-v7a`, and `x86_64`, reached from Kotlin through a JNI
  wrapper (`opus_jni_wrapper.cpp`). Audio is captured with `AudioRecord`.
- **JS/TS:** the public API is a thin wrapper over the native module
  (`src/OpuslibModule.ts`) plus shared types (`src/Opuslib.types.ts`). The web
  target is a stub.

The API surface is intentionally small: `getPermissionsAsync()`,
`requestPermissionsAsync()`, `startStreaming(config)`, `stopStreaming()`,
`pauseStreaming()`, `resumeStreaming()`, and five event streams: `audioChunk`
(raw Opus packets), `audioStarted`, `audioEnd`, `amplitude` (RMS/peak for
visualization), and `error`. An Expo config plugin lives in `app.plugin.js` / `plugin/src/withOpuslib.ts`.

> **DRED note:** the types and docs reference Deep Redundancy (DRED), but it is
> currently **disabled** in both native builds (`-DOPUS_DRED=OFF`). The
> `dredDuration` config field is reserved for future use. Keep marketing/docs
> honest about this until DRED is actually wired up.

## Repository layout

```
opuslib/
├── app.plugin.js         # Expo config plugin entry point (published)
├── plugin/               # Expo config plugin source + plugin/build/ output
├── src/                  # TypeScript: public API + types (published as build/)
├── ios/                  # Swift module, Obj-C CTL helpers, podspec (source build)
├── android/              # Kotlin module + C++/JNI wrapper, CMake, gradle
├── opus-1.6.1/           # Vendored Opus 1.6.1 source, compiled per platform
├── example/              # Local Expo app for manual testing (NOT published)
├── build/                # Compiled TS output (generated; published, gitignored)
├── scripts/              # Native codec tests, JNI alignment & tarball checks (NOT published)
├── .github/              # CI/release workflows, Dependabot, and issue/PR templates (NOT published)
├── README.md             # User-facing documentation (published)
├── CHANGELOG.md          # Release history (published)
├── CONTRIBUTING.md       # Contributor guide (published)
├── CODE_OF_CONDUCT.md    # (published)
└── docs/                 # Internal maintainer docs (NOT published)
```

## Toolchain

- **Node:** pinned in `.nvmrc`. Run `nvm use` first.
- **Build scripts:** driven via `package.json` and `expo-module-scripts`:
  - `npm run build`: compile TypeScript to `build/` and `plugin/build/` (non-watch)
  - `npm run clean`: remove `build/` and `plugin/build/`
  - `npm run lint`: oxlint (config in `oxlint.config.mjs`), fails on warnings
  - `CI=true npm test`: Jest unit suite covering wrapper, validation, web stub, and Expo config plugin
  - `npm run test:tarball`: verify `npm pack --dry-run --json` against required/forbidden lists
  - `npm run prepare`: cleans `build/` and `plugin/build/` and rebuilds both. npm runs it on `npm install`, `npm pack`, `npm publish` and git installs.
- **iOS native:** Xcode 15+, CMake (for the Opus source build), CocoaPods.
- **Android native:** Android Studio, NDK, CMake 3.22.1 (per `build.gradle`).

## Local development

```bash
nvm use
npm install
npm run build

cd example
npm install
npx expo run:ios       # or: npx expo run:android
```

Because the native side compiles Opus from source, native changes require a full
rebuild. After editing native code:

```bash
# iOS
npm run open:ios
cd ios && rm -rf Pods Podfile.lock opus-build && pod install

# Android
npm run open:android
cd android && ./gradlew clean && rm -rf .cxx build
```

`npm test` runs a Jest unit suite (`src/__tests__/`) over the JS/TS wrapper:
native-module delegation, event-subscription routing, and the web stub. It runs
under the `jest-expo/ios` preset (native platform resolution) with `expo`
mocked, so no native binary or device is required; config lives in
`jest.config.js` + `babel.config.js`.

`scripts/test-native-opus.c` compiles against the vendored `opus-1.6.1/` source
on a host runner in CI to verify encode/decode roundtrips, lookahead, and invalid
argument rejection across all supported mono sample rates and frame sizes.
On-device capture still requires manual verification on physical iOS and Android
devices as the release gate for capture changes.

For Android linker changes, build `opuslib-jni` with the app's supported NDK
for `arm64-v8a` and `x86_64`. Then run
`python3 scripts/check-android-jni-alignment.py` on both built `.so` files.
The check reads the actual ELF program headers and fails if any 64-bit LOAD
segment is aligned below 16 KB. NDK r27 requires the target link flags in
`android/src/main/cpp/CMakeLists.txt`; NDK r28 and later align to 16 KB by
default. Also verify that the consuming app packages all supported ABIs and
that its generated APKs are zip-aligned.

## What gets published vs. what doesn't

`package.json` defines an explicit `files` allowlist (with `.npmignore` as
defense-in-depth). The published package deliberately **includes** the vendored
`opus-1.6.1/` source (the build depends on it) along with `app.plugin.js`,
`expo-module.config.json`, `plugin/build/`, `src/` (excluding
`__tests__`/`__mocks__`), `build/`, `ios/` (excluding `ios/opus-build/`),
`android/` (excluding build/gradle/test dirs), and user-facing docs.

It deliberately **excludes**:

- `example/`, `docs/`, `scripts/`, `.github/`
- unused `opus-1.6.1/dnn/*_data.c` neural weights (`-DOPUS_DRED=OFF`), `opus-1.6.1/tests/`, and `opus-1.6.1/doc/` (retained in git for future DRED work)
- local native build artifacts (`ios/opus-build/`, `android/.cxx/`, `android/build/`)
- dev config dotfiles and internal files (`ROADMAP.md`, `CLAUDE.md`, `SECURITY.md`, test files)

`ios/Opuslib.podspec` caches `ios/opus-build/Opus.xcframework` using a SHA-256 key (`ios/opus-build/.cache-key`) over the podspec, Xcode SDK versions, and Opus source files. Set `OPUSLIB_FORCE_REBUILD=1` before `pod install` to bypass the cache.

Always run `npm run test:tarball` before publishing to audit the tarball contents.

## Versioning & release

Releases are staged automatically via `.github/workflows/release.yml` using
npm Trusted Publishing (OIDC) and `npm stage publish --provenance` whenever a
`v*` tag is pushed, then approved with 2FA on npmjs.com (or via
`npm stage approve`) before going live.

### One-time npm Trusted Publisher setup

On npmjs.com (`https://www.npmjs.com/package/opuslib/access`), open **Trusted
Publisher** -> **GitHub Actions**:

- **Organization or user:** `Scdales`
- **Repository:** `opuslib`
- **Workflow filename:** `release.yml`
- **Environment:** (leave blank unless you configure a GitHub Environment)
- **Allowed actions:** leave **Publish directly** and **Manage dist-tags** unchecked so `npm stage publish` requires 2FA approval before going live.

### Cutting a release

The version lives in `package.json` and is read by the iOS podspec. Android's
`version`, `versionName`, and `versionCode` in `android/build.gradle` are tracked
separately; `release.yml` validates `version` and `versionName` against the git
tag, while `versionCode` must be incremented manually.

```bash
nvm use

# 1. Bump version in package.json, package-lock.json, and android/build.gradle
#    (including versionCode), and update CHANGELOG.md.
# 2. Verify locally:
npm run lint
npm run prepare
CI=true npm test
npm run test:tarball

# 3. Commit, merge/push to main, then tag the release commit:
git tag -a v0.x.x -m "Release v0.x.x"
git push origin v0.x.x

# 4. Approve the staged release with 2FA on npmjs.com (Staged Packages tab)
#    or via `npm stage approve <stage-id>` (requires npm >= 11.15.0).
```

For manual publishing fallback, run `npm publish` locally after the verification
checks above. Prerelease tags containing `-` (for example `v0.4.0-rc.1`) are
automatically staged under the `next` dist-tag instead of `latest`.

Keep `android/build.gradle` (`version`, `versionName`, `versionCode`) and
`CHANGELOG.md` aligned with `package.json` on every release.

## Upgrading Opus

To move to a newer Opus release:

1. Replace the `opus-1.6.1/` tree with the new official source (and rename the
   directory + every path that references it: podspec, `CMakeLists.txt`,
   gradle).
2. Re-verify the CMake flags (`OPUS_DRED`, `OPUS_BUILD_SHARED_LIBRARY`,
   `OPUS_BUILD_TESTING`, `OPUS_BUILD_PROGRAMS`) still exist and behave the same.
3. Rebuild and re-run the full manual device check on both platforms: the C ABI
   surface used by the JNI/Swift wrappers can shift between releases.
4. Update the version references in `README.md` and `src/index.ts` doc comments.

## Key files when debugging

- `ios/OpusEncoder.swift`, `ios/AudioEngineManager.swift`: capture + encode loop
- `ios/OpusCtlHelpers.h`, `ios/OpusCtlHelpers.m`: Opus CTL bridging
- `android/.../OpusEncoder.kt`, `AudioRecordManager.kt`: capture + encode loop
- `android/src/main/cpp/opus_jni_wrapper.cpp`: JNI <-> Opus C boundary
- `src/Opuslib.types.ts`: the contract shared across all platforms
