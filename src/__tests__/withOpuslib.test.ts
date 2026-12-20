import type { ExpoConfig } from '@expo/config-types'
import { AndroidConfig, withInfoPlist } from 'expo/config-plugins'

import withOpuslibPlugin, {
  DEFAULT_MICROPHONE_PERMISSION,
  withOpuslib,
} from '../../plugin/src/withOpuslib'

jest.mock('expo/config-plugins', () => {
  const actual = jest.requireActual('expo/config-plugins')
  return {
    ...actual,
    withInfoPlist: jest.fn((config, action) => {
      const modResults = { ...(config.ios?.infoPlist ?? {}) }
      const updated = action({ ...config, modResults })
      return {
        ...config,
        ios: {
          ...config.ios,
          infoPlist: updated.modResults,
        },
      }
    }),
    AndroidConfig: {
      ...actual.AndroidConfig,
      Permissions: {
        ...actual.AndroidConfig.Permissions,
        withPermissions: jest.fn((config, permissions: string[]) => ({
          ...config,
          android: {
            ...config.android,
            permissions: [
              ...(config.android?.permissions ?? []),
              ...permissions,
            ],
          },
        })),
        withBlockedPermissions: jest.fn((config, permissions: string[]) => ({
          ...config,
          android: {
            ...config.android,
            blockedPermissions: [
              ...(config.android?.blockedPermissions ?? []),
              ...permissions,
            ],
          },
        })),
      },
    },
  }
})

function createConfig(overrides: Partial<ExpoConfig> = {}): ExpoConfig {
  return {
    name: 'test-app',
    slug: 'test-app',
    ...overrides,
  }
}

describe('withOpuslib Expo config plugin', () => {
  it('adds default iOS microphone usage description and Android RECORD_AUDIO permission', () => {
    const result = withOpuslib(createConfig())

    expect(result.ios?.infoPlist?.NSMicrophoneUsageDescription).toBe(
      DEFAULT_MICROPHONE_PERMISSION,
    )
    expect(result.android?.permissions).toContain(
      'android.permission.RECORD_AUDIO',
    )
    expect(withInfoPlist).toHaveBeenCalledTimes(1)
    expect(AndroidConfig.Permissions.withPermissions).toHaveBeenCalledWith(
      expect.anything(),
      ['android.permission.RECORD_AUDIO'],
    )
  })

  it('uses custom microphonePermission and overrides existing value when provided', () => {
    const existing = createConfig({
      ios: {
        infoPlist: {
          NSMicrophoneUsageDescription: 'Old description',
        },
      },
    })
    const result = withOpuslib(existing, {
      microphonePermission: 'Record voice notes',
    })

    expect(result.ios?.infoPlist?.NSMicrophoneUsageDescription).toBe(
      'Record voice notes',
    )
  })

  it('preserves existing non-empty NSMicrophoneUsageDescription when microphonePermission is omitted or empty', () => {
    const existing = createConfig({
      ios: {
        infoPlist: {
          NSMicrophoneUsageDescription: 'Already configured',
        },
      },
    })

    expect(
      withOpuslib(existing).ios?.infoPlist?.NSMicrophoneUsageDescription,
    ).toBe('Already configured')
    expect(
      withOpuslib(existing, { microphonePermission: '' }).ios?.infoPlist
        ?.NSMicrophoneUsageDescription,
    ).toBe('Already configured')
  })

  it('falls back to default description when microphonePermission and existing value are empty strings', () => {
    const emptyExisting = createConfig({
      ios: {
        infoPlist: {
          NSMicrophoneUsageDescription: '',
        },
      },
    })

    const result = withOpuslib(emptyExisting, { microphonePermission: '' })
    expect(result.ios?.infoPlist?.NSMicrophoneUsageDescription).toBe(
      DEFAULT_MICROPHONE_PERMISSION,
    )
  })

  it('skips iOS Info.plist modification when microphonePermission is false', () => {
    const result = withOpuslib(createConfig(), { microphonePermission: false })

    expect(withInfoPlist).not.toHaveBeenCalled()
    expect(result.ios?.infoPlist).toBeUndefined()
    expect(result.android?.permissions).toContain(
      'android.permission.RECORD_AUDIO',
    )
  })

  it('blocks Android RECORD_AUDIO permission when recordAudioAndroid is false', () => {
    const result = withOpuslib(createConfig(), { recordAudioAndroid: false })

    expect(AndroidConfig.Permissions.withPermissions).not.toHaveBeenCalled()
    expect(
      AndroidConfig.Permissions.withBlockedPermissions,
    ).toHaveBeenCalledWith(expect.anything(), [
      'android.permission.RECORD_AUDIO',
    ])
    expect(result.android?.blockedPermissions).toContain(
      'android.permission.RECORD_AUDIO',
    )
    expect(result.ios?.infoPlist?.NSMicrophoneUsageDescription).toBe(
      DEFAULT_MICROPHONE_PERMISSION,
    )
  })

  it('exports a run-once default plugin that only runs once per config', () => {
    const config = createConfig()
    const first = withOpuslibPlugin(config)
    const second = withOpuslibPlugin(first)

    expect(withInfoPlist).toHaveBeenCalledTimes(1)
    expect(AndroidConfig.Permissions.withPermissions).toHaveBeenCalledTimes(1)
    expect(second.ios?.infoPlist?.NSMicrophoneUsageDescription).toBe(
      DEFAULT_MICROPHONE_PERMISSION,
    )
  })
})
