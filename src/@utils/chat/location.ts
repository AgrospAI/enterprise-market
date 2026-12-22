/**
 * The user's current position, for questions about the parcel where they are.
 * Only the browser can read it (Geolocation API), and only after the user
 * presses "Share my location" and allows it in the browser's own prompt. The
 * chat server checks it and forwards it to the MCP server, whose
 * get_user_location tool gives it to the model.
 */

/** The fields of the browser's GeolocationPosition the MCP server reads. */
export interface UserLocation {
  /** WGS84 degrees. */
  latitude: number
  longitude: number
  /** Radius of the 95% confidence circle, in metres. */
  accuracy: number
  /** When the browser took the position, in milliseconds since the epoch. */
  timestamp: number
}

/**
 * A position less precise than this cannot tell one parcel from the next: a
 * laptop in the field, with no Wi-Fi around, is placed by its IP address,
 * often kilometres away. A phone's GPS gives a few metres.
 */
export const LOCATION_MAX_ACCURACY_M = 100
/** A position older than this is not where the user is now: it is not sent. */
export const LOCATION_MAX_AGE_MS = 10 * 60 * 1000
/**
 * The browser's own timeout only starts once the user has allowed the
 * location: a permission prompt that never shows (Safari, with the location
 * turned off for it in macOS) would leave the button waiting for ever.
 */
export const LOCATION_WAIT_MS = 60_000
/** The MCP server refuses positions further ahead of its clock than this. */
const CLOCK_SKEW_MS = 5 * 60 * 1000
/** As the MCP server accepts it, so the card shows all of it. */
export const LOCATION_PURPOSE_MAX_CHARS = 160
/** The shape of the MCP server's request to share the location. */
const LOCATION_REQUEST_VERSION = 1

const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

/**
 * A position checked field by field and rebuilt without anything else: it
 * comes from the browser.
 */
export function parseUserLocation(
  value: unknown,
  now = Date.now()
): UserLocation | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined
  }
  const { latitude, longitude, accuracy, timestamp } = value as Record<
    string,
    unknown
  >
  if (
    !isNumber(latitude) ||
    latitude < -90 ||
    latitude > 90 ||
    !isNumber(longitude) ||
    longitude < -180 ||
    longitude > 180 ||
    !isNumber(accuracy) ||
    accuracy < 0 ||
    !isNumber(timestamp) ||
    !Number.isInteger(timestamp) ||
    timestamp <= 0 ||
    timestamp > now + CLOCK_SKEW_MS
  ) {
    return undefined
  }
  return { latitude, longitude, accuracy, timestamp }
}

export function isPreciseLocation(location: UserLocation): boolean {
  return location.accuracy <= LOCATION_MAX_ACCURACY_M
}

export function isFreshLocation(
  location: UserLocation,
  now = Date.now()
): boolean {
  return now - location.timestamp <= LOCATION_MAX_AGE_MS
}

/** What the chat shows next to the button: why the model wants the location. */
export interface LocationRequest {
  purpose?: string
}

/**
 * The request to share the location in a result of get_user_location, when
 * the user has not shared it or it is too old. Undefined for a result that
 * has the location, or of an unknown shape.
 */
export function parseLocationRequest(
  structured: unknown
): LocationRequest | undefined {
  const result = structured as {
    shared?: unknown
    request?: { kind?: unknown; version?: unknown; purpose?: unknown }
  }
  if (
    result?.shared !== false ||
    result.request?.kind !== 'location' ||
    result.request.version !== LOCATION_REQUEST_VERSION
  ) {
    return undefined
  }
  const { purpose } = result.request
  return typeof purpose === 'string' &&
    purpose.trim() &&
    purpose.length <= LOCATION_PURPOSE_MAX_CHARS
    ? { purpose: purpose.trim() }
    : {}
}

export type LocationErrorReason =
  | 'unsupported'
  | 'denied'
  | 'unavailable'
  | 'imprecise'

export class LocationError extends Error {
  /**
   * @param accuracy For 'imprecise': the radius the browser gave, in metres,
   * so the user is told how far off it is.
   */
  constructor(
    readonly reason: LocationErrorReason,
    readonly accuracy?: number
  ) {
    super(`Location ${reason}`)
    this.name = 'LocationError'
  }
}

/** The browser's answer so far, where it can tell it. */
async function geolocationPermission(
  permissions: Permissions | undefined
): Promise<PermissionState | undefined> {
  try {
    return (await permissions?.query({ name: 'geolocation' }))?.state
  } catch {
    return undefined
  }
}

/**
 * Asks the browser for the user's position. The browser shows its own
 * permission prompt the first time; this is only called when the user pressed
 * the button. A position too rough to find a parcel is refused, not sent.
 */
export async function readBrowserLocation(
  geolocation: Geolocation | undefined = typeof navigator === 'undefined'
    ? undefined
    : navigator.geolocation,
  waitMs = LOCATION_WAIT_MS,
  permissions: Permissions | undefined = typeof navigator === 'undefined'
    ? undefined
    : navigator.permissions
): Promise<UserLocation> {
  // Refused already, by the user or by the system: Safari, with the location
  // turned off for it in macOS, shows no prompt and only fails once the
  // timeout is over, as if the position could not be read.
  if (geolocation && (await geolocationPermission(permissions)) === 'denied') {
    throw new LocationError('denied')
  }
  return new Promise((resolve, reject) => {
    if (!geolocation) {
      reject(new LocationError('unsupported'))
      return
    }
    const timer = setTimeout(
      () => reject(new LocationError('unavailable')),
      waitMs
    )
    geolocation.getCurrentPosition(
      (position) => {
        clearTimeout(timer)
        const location = parseUserLocation({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy: position.coords.accuracy,
          timestamp: Math.round(position.timestamp)
        })
        if (!location) reject(new LocationError('unavailable'))
        else if (!isPreciseLocation(location)) {
          reject(new LocationError('imprecise', location.accuracy))
        } else resolve(location)
      },
      (error) => {
        clearTimeout(timer)
        reject(
          new LocationError(
            error.code === error.PERMISSION_DENIED ? 'denied' : 'unavailable'
          )
        )
      },
      // A parcel needs the GPS, not the network's guess; a fix from the last
      // minute is still where the user is.
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 60_000 }
    )
  })
}
