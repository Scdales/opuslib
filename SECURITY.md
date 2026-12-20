# Security Policy

## Supported Versions

Security fixes are applied to the latest published minor release on `main`.

| Version | Supported |
| --- | --- |
| Latest (`main`) | Yes |
| Older releases | No |

## Reporting a Vulnerability

Please do not open a public GitHub issue for security vulnerabilities, especially issues affecting native C/C++/JNI/Swift memory safety or the vendored Opus source tree.

Report vulnerabilities privately using one of:

1. [GitHub Private Vulnerability Reporting](https://github.com/Scdales/opuslib/security/advisories/new) (preferred)
2. Email: `opuslib@outlook.com`

Include a clear description of the issue, affected platform/version, and minimal reproduction steps or proof of concept. You can expect an acknowledgment within 5 business days.

## Scope

- TypeScript/JavaScript wrapper and validation (`src/`)
- iOS native module and Objective-C/Swift bridge (`ios/`)
- Android native module and C++/JNI wrapper (`android/`)
- Vendored Opus codec integration (`opus-1.6.1/`)
