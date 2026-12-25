import { execFileSync } from 'node:child_process'

const REQUIRED_FILES = [
  'package.json',
  'expo-module.config.json',
  'app.plugin.js',
  'build/index.js',
  'build/index.d.ts',
  'plugin/build/withOpuslib.js',
  'plugin/build/withOpuslib.d.ts',
  'ios/Opuslib.podspec',
  'ios/OpuslibModule.swift',
  'ios/PcmEncoderSession.swift',
  'ios/OpusCtlHelpers.m',
  'android/build.gradle',
  'android/src/main/AndroidManifest.xml',
  'android/src/main/java/expo/modules/opuslib/PcmEncoderSession.kt',
  'android/src/main/cpp/CMakeLists.txt',
  'android/src/main/cpp/opus_jni_wrapper.cpp',
  'opus-1.6.1/CMakeLists.txt',
  'opus-1.6.1/COPYING',
  'README.md',
  'CHANGELOG.md',
  'LICENSE',
]

const FORBIDDEN_PATTERNS = [
  /^ROADMAP\.md$/,
  /^CLAUDE\.md$/,
  /^SECURITY\.md$/,
  /^\.github\//,
  /^\.nvmrc$/,
  /^\.prettierrc$/,
  /^babel\.config\.js$/,
  /^jest\.config\.js$/,
  /^oxlint\.config\.mjs$/,
  /^tsconfig\.json$/,
  /^plugin\/tsconfig\.json$/,
  /^plugin\/src\//,
  /\.tsbuildinfo$/,
  /^docs\//,
  /^scripts\//,
  /^example\//,
  /\/__tests__\//,
  /\/__mocks__\//,
  /^ios\/opus-build\//,
  /^android\/\.cxx\//,
  /^android\/\.gradle\//,
  /^android\/build\//,
  /^android\/local\.properties$/,
  /^android\/src\/(?:test|androidTest)\//,
  /^opus-1\.6\.1\/dnn\/.*_data\.c$/,
  /^opus-1\.6\.1\/tests\//,
  /^opus-1\.6\.1\/doc\//,
  /OpuslibView/,
  /opus_ctl_helpers/,
]

const skipPrepare = process.argv.includes('--skip-prepare')
if (!skipPrepare) {
  execFileSync('npm', ['run', 'prepare'], { stdio: 'inherit' })
}

const raw = execFileSync(
  'npm',
  ['pack', '--dry-run', '--json', '--ignore-scripts'],
  {
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
  },
)

const [packInfo] = JSON.parse(raw)
const filePaths = new Set(packInfo.files.map((entry) => entry.path))

const missing = REQUIRED_FILES.filter((file) => !filePaths.has(file))
const forbidden = [...filePaths].filter((file) =>
  FORBIDDEN_PATTERNS.some((pattern) => pattern.test(file)),
)

if (missing.length > 0 || forbidden.length > 0) {
  if (missing.length > 0) {
    console.error('Missing required files in tarball:', missing)
  }
  if (forbidden.length > 0) {
    console.error('Forbidden files leaked into tarball:', forbidden)
  }
  process.exit(1)
}

console.log(
  `PASS tarball check: ${packInfo.entryCount} files (${(packInfo.size / (1024 * 1024)).toFixed(2)} MB packed, ${(packInfo.unpackedSize / (1024 * 1024)).toFixed(2)} MB unpacked)`,
)
