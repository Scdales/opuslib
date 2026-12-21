require 'json'

package = JSON.parse(File.read(File.join(__dir__, '..', 'package.json')))

Pod::Spec.new do |s|
  s.name           = 'Opuslib'
  s.version        = package['version']
  s.summary        = package['description']
  s.description    = package['description']
  s.license        = package['license']
  s.author         = package['author']
  s.homepage       = package['homepage']
  s.platforms      = {
    :ios => '15.1'
  }
  s.swift_version  = '5.9'
  s.source         = { git: 'https://github.com/Scdales/opuslib' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.prepare_command = <<-CMD
    set -euo pipefail
    command -v cmake >/dev/null 2>&1 || {
      echo "Error: cmake is required to build opuslib. Install it with 'brew install cmake'." >&2
      exit 1
    }

    CACHE_KEY="$(
      {
        xcrun --sdk iphoneos --show-sdk-version
        xcrun --sdk iphoneos --show-sdk-build-version
        xcrun --sdk iphonesimulator --show-sdk-version
        xcrun --sdk iphonesimulator --show-sdk-build-version
        xcrun --sdk iphoneos clang --version | sed -n '1p'
        cmake --version | sed -n '1p'
        shasum -a 256 Opuslib.podspec
        (
          cd ../opus-1.6.1
          find . -type f \
            ! -path './dnn/*_data.c' \
            ! -path './tests/*' \
            ! -path './doc/*' \
            -print0 \
            | LC_ALL=C sort -z \
            | xargs -0 shasum -a 256
        )
      } | shasum -a 256 | awk '{print $1}'
    )"

    cache_valid=1
    if [ "${OPUSLIB_FORCE_REBUILD:-0}" = "1" ] \
      || [ ! -f opus-build/.cache-key ] \
      || [ "$(cat opus-build/.cache-key)" != "$CACHE_KEY" ]; then
      cache_valid=0
    else
      for f in \
        opus-build/Opus.xcframework/Info.plist \
        opus-build/Opus.xcframework/ios-arm64/libopus.a \
        opus-build/Opus.xcframework/ios-arm64_x86_64-simulator/libopus.a \
        opus-build/include/opus/opus.h \
        opus-build/include/opus/opus_defines.h \
        opus-build/include/opus/opus_multistream.h \
        opus-build/include/opus/opus_projection.h \
        opus-build/include/opus/opus_types.h; do
        [ -f "$f" ] || { cache_valid=0; break; }
      done
    fi

    if [ "$cache_valid" = "1" ]; then
      echo "Opus.xcframework cache hit ($CACHE_KEY); skipping rebuild."
      exit 0
    fi

    rm -rf opus-build
    for platform in iphoneos iphonesimulator; do
      if [ "$platform" = iphoneos ]; then archs="arm64"; else archs="arm64;x86_64"; fi
      cmake -S ../opus-1.6.1 -B "opus-build/$platform" \
        -DCMAKE_BUILD_TYPE=Release \
        -DCMAKE_SYSTEM_NAME=iOS \
        -DCMAKE_OSX_DEPLOYMENT_TARGET=15.1 \
        -DCMAKE_OSX_ARCHITECTURES="$archs" \
        -DCMAKE_OSX_SYSROOT="$platform" \
        -DOPUS_DRED=OFF \
        -DOPUS_BUILD_SHARED_LIBRARY=OFF \
        -DOPUS_BUILD_TESTING=OFF \
        -DOPUS_BUILD_PROGRAMS=OFF
      cmake --build "opus-build/$platform" --target opus -j "$(sysctl -n hw.ncpu)"
    done
    mkdir -p opus-build/include/opus
    cp ../opus-1.6.1/include/opus{,_defines,_multistream,_projection,_types}.h opus-build/include/opus/
    xcodebuild -create-xcframework \
      -library opus-build/iphoneos/libopus.a \
      -library opus-build/iphonesimulator/libopus.a \
      -output opus-build/Opus.xcframework
    printf '%s\n' "$CACHE_KEY" > opus-build/.cache-key
  CMD

  s.vendored_frameworks = 'opus-build/Opus.xcframework'

  # Swift/Objective-C compatibility
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'HEADER_SEARCH_PATHS' => '"$(PODS_TARGET_SRCROOT)/../opus-1.6.1/include"'
  }

  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
  s.exclude_files = "opus-build/{iphoneos,iphonesimulator}/**"
end
