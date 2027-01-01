/** The crypto surface these helpers need; tests hand in their own source. */
export type RandomSource = {
  randomUUID?: (() => string) | undefined
  getRandomValues?: ((bytes: Uint8Array) => Uint8Array) | undefined
}

/** Formats 16 random bytes as a v4 UUID (sets the version and variant bits in place). */
export function uuidFromBytes(bytes: Uint8Array): string {
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function randomBytes(source: RandomSource): ((bytes: Uint8Array) => Uint8Array) | null {
  const get = source.getRandomValues
  return typeof get === 'function' ? (bytes) => get.call(source, bytes) : null
}

/**
 * A v4 UUID from the native `crypto.randomUUID` when the context has it, else from
 * `crypto.getRandomValues`: an insecure context (a LAN dev preview over HTTP) has only the latter.
 */
export function randomUuid(source: RandomSource | undefined = globalThis.crypto as RandomSource | undefined): string {
  if (!source) throw new Error('crypto.randomUUID and crypto.getRandomValues are unavailable')
  if (typeof source.randomUUID === 'function') return source.randomUUID()
  const fill = randomBytes(source)
  if (!fill) throw new Error('crypto.randomUUID and crypto.getRandomValues are unavailable')
  return uuidFromBytes(fill(new Uint8Array(16)))
}

/**
 * Installs `crypto.randomUUID` from `getRandomValues` when the context lacks it, so the dev-only
 * @nuxt/a11y plugin boots on an insecure LAN address. Leaves a native function alone.
 */
export function installRandomUuidFallback(source: RandomSource | undefined = globalThis.crypto as RandomSource | undefined): boolean {
  if (!source || typeof source.randomUUID === 'function') return false
  const fill = randomBytes(source)
  if (!fill) return false
  const fallback = () => uuidFromBytes(fill(new Uint8Array(16)))
  try {
    Object.defineProperty(source, 'randomUUID', { value: fallback, configurable: true, writable: true })
  } catch {
    try {
      source.randomUUID = fallback
    } catch {
      return false
    }
  }
  return typeof source.randomUUID === 'function'
}
