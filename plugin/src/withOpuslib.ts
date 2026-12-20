import {
  AndroidConfig,
  type ConfigPlugin,
  createRunOncePlugin,
  withInfoPlist,
} from 'expo/config-plugins'

export const DEFAULT_MICROPHONE_PERMISSION =
  'Allow $(PRODUCT_NAME) to access your microphone.'

export interface OpuslibPluginProps {
  microphonePermission?: string | false
  recordAudioAndroid?: boolean
}

declare function require(id: string): unknown

const pkg = require('../../package.json') as {
  name: string
  version: string
}

export const withOpuslib: ConfigPlugin<OpuslibPluginProps | void> = (
  config,
  props,
) => {
  const { microphonePermission, recordAudioAndroid } = props ?? {}

  if (microphonePermission !== false) {
    config = withInfoPlist(config, (modConfig) => {
      modConfig.modResults.NSMicrophoneUsageDescription =
        microphonePermission ||
        modConfig.modResults.NSMicrophoneUsageDescription ||
        DEFAULT_MICROPHONE_PERMISSION
      return modConfig
    })
  }

  if (recordAudioAndroid === false) {
    config = AndroidConfig.Permissions.withBlockedPermissions(config, [
      'android.permission.RECORD_AUDIO',
    ])
  } else {
    config = AndroidConfig.Permissions.withPermissions(config, [
      'android.permission.RECORD_AUDIO',
    ])
  }

  return config
}

export default createRunOncePlugin(withOpuslib, pkg.name, pkg.version)
