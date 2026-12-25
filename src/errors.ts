import type { OpusStreamErrorCode } from './Opuslib.types'

export class OpusStreamError extends Error {
  readonly code: OpusStreamErrorCode | (string & {})

  constructor(code: OpusStreamErrorCode | (string & {}), message: string) {
    super(message)
    this.name = 'OpusStreamError'
    this.code = code
    Object.setPrototypeOf(this, new.target.prototype)
  }
}
