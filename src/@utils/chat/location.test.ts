/**
 * @jest-environment node
 */
import {
  LOCATION_MAX_AGE_MS,
  LocationError,
  isFreshLocation,
  parseLocationRequest,
  parseUserLocation,
  readBrowserLocation
} from './location'
import { mcpHeaders } from '../../pages/api/chat/_mcp'

const NOW = Date.UTC(2026, 11, 21, 12, 0, 0)
/** A field near Lleida. */
const LLEIDA = {
  latitude: 41.6176,
  longitude: 0.62,
  accuracy: 12.4,
  timestamp: NOW
}

describe('parseUserLocation', () => {
  it('keeps only the fields the MCP server reads', () => {
    expect(parseUserLocation({ ...LLEIDA, altitude: 150 }, NOW)).toEqual(LLEIDA)
  })

  it.each([
    ['latitude out of range', { ...LLEIDA, latitude: -90.5 }],
    ['longitude out of range', { ...LLEIDA, longitude: 180.5 }],
    ['latitude as text', { ...LLEIDA, latitude: '41.6' }],
    ['no accuracy', { ...LLEIDA, accuracy: undefined }],
    ['negative accuracy', { ...LLEIDA, accuracy: -3 }],
    ['fractional timestamp', { ...LLEIDA, timestamp: NOW + 0.5 }],
    ['timestamp far in the future', { ...LLEIDA, timestamp: NOW + 600_000 }],
    ['an array', [41.6, 0.62]],
    ['text', '41.6,0.62'],
    ['null', null]
  ])('refuses %s', (_, value) => {
    expect(parseUserLocation(value, NOW)).toBeUndefined()
  })

  it('accepts a browser clock a little ahead', () => {
    expect(
      parseUserLocation({ ...LLEIDA, timestamp: NOW + 60_000 }, NOW)
    ).toBeDefined()
  })
})

describe('isFreshLocation', () => {
  it('is fresh for ten minutes', () => {
    expect(isFreshLocation(LLEIDA, NOW + LOCATION_MAX_AGE_MS)).toBe(true)
    expect(isFreshLocation(LLEIDA, NOW + LOCATION_MAX_AGE_MS + 1)).toBe(false)
  })
})

describe('parseLocationRequest', () => {
  const request = { kind: 'location', version: 1 }

  it('reads the request of a result without a location', () => {
    expect(
      parseLocationRequest({
        shared: false,
        reason: 'not_shared',
        request: { ...request, purpose: '  Para tu parcela ' }
      })
    ).toEqual({ purpose: 'Para tu parcela' })
    expect(
      parseLocationRequest({ shared: false, reason: 'stale', request })
    ).toEqual({})
  })

  it('drops a purpose too long for the card', () => {
    expect(
      parseLocationRequest({
        shared: false,
        request: { ...request, purpose: 'x'.repeat(161) }
      })
    ).toEqual({})
  })

  it.each([
    ['a shared location', { shared: true, location: LLEIDA }],
    ['another version', { shared: false, request: { ...request, version: 2 } }],
    [
      'another kind',
      { shared: false, request: { ...request, kind: 'compute' } }
    ],
    ['nothing', undefined]
  ])('ignores %s', (_, structured) => {
    expect(parseLocationRequest(structured)).toBeUndefined()
  })
})

describe('readBrowserLocation', () => {
  const PERMISSION_DENIED = 1
  const POSITION_UNAVAILABLE = 2

  function geolocation(
    answer: (
      ok: PositionCallback,
      fail: PositionErrorCallback,
      options?: PositionOptions
    ) => void
  ) {
    return {
      getCurrentPosition: jest.fn(answer)
    } as unknown as Geolocation
  }

  const positionError = (code: number) =>
    ({
      code,
      PERMISSION_DENIED,
      POSITION_UNAVAILABLE,
      TIMEOUT: 3
    } as GeolocationPositionError)

  it('says the location is blocked when the browser already refuses it', async () => {
    const browser = geolocation(() => undefined)
    const permissions = {
      query: jest.fn().mockResolvedValue({ state: 'denied' })
    } as unknown as Permissions

    await expect(
      readBrowserLocation(browser, 60_000, permissions)
    ).rejects.toMatchObject({ reason: 'denied' })
    expect(browser.getCurrentPosition).not.toHaveBeenCalled()
  })

  it('asks the browser when the permission is not known yet', async () => {
    const browser = geolocation((ok) =>
      ok({
        coords: { latitude: 41.6, longitude: 0.6, accuracy: 10 },
        timestamp: Date.now()
      } as GeolocationPosition)
    )
    const permissions = {
      query: jest.fn().mockRejectedValue(new TypeError('unsupported'))
    } as unknown as Permissions

    await expect(
      readBrowserLocation(browser, 60_000, permissions)
    ).resolves.toMatchObject({ accuracy: 10 })
  })

  it('gives up when the browser never answers', async () => {
    jest.useFakeTimers()
    try {
      // A permission prompt that never shows: no callback is ever called.
      const read = readBrowserLocation(
        geolocation(() => undefined),
        60_000
      )
      const refused = expect(read).rejects.toMatchObject({
        reason: 'unavailable'
      })
      await jest.advanceTimersByTimeAsync(60_000)
      await refused
    } finally {
      jest.useRealTimers()
    }
  })

  it('reads a precise position', async () => {
    const browser = geolocation((ok) =>
      ok({
        coords: { latitude: 41.6176, longitude: 0.62, accuracy: 8 },
        timestamp: Date.now()
      } as GeolocationPosition)
    )
    await expect(readBrowserLocation(browser)).resolves.toMatchObject({
      latitude: 41.6176,
      longitude: 0.62,
      accuracy: 8
    })
    expect(
      jest.mocked(browser.getCurrentPosition).mock.calls[0][2]
    ).toMatchObject({ enableHighAccuracy: true })
  })

  it('refuses a position too rough to find a parcel', async () => {
    const at = (accuracy: number) =>
      geolocation((ok) =>
        ok({
          coords: { latitude: 41.6176, longitude: 0.62, accuracy },
          timestamp: Date.now()
        } as GeolocationPosition)
      )
    await expect(readBrowserLocation(at(100))).resolves.toMatchObject({
      accuracy: 100
    })
    // A laptop without Wi-Fi around, placed by its IP address.
    await expect(readBrowserLocation(at(5000))).rejects.toMatchObject({
      reason: 'imprecise',
      accuracy: 5000
    })
  })

  it('says why it failed', async () => {
    await expect(readBrowserLocation(undefined)).rejects.toEqual(
      new LocationError('unsupported')
    )
    await expect(
      readBrowserLocation(
        geolocation((_, fail) => fail(positionError(PERMISSION_DENIED)))
      )
    ).rejects.toMatchObject({ reason: 'denied' })
    await expect(
      readBrowserLocation(
        geolocation((_, fail) => fail(positionError(POSITION_UNAVAILABLE)))
      )
    ).rejects.toMatchObject({ reason: 'unavailable' })
  })
})

describe('mcpHeaders', () => {
  const ADDRESS = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8'

  it('sends the shared position as JSON next to the address', () => {
    const headers = mcpHeaders('token', ADDRESS, LLEIDA)
    expect(headers['X-AgrospAI-User-Address']).toBe(
      '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
    )
    expect(JSON.parse(headers['X-AgrospAI-User-Location'])).toEqual(LLEIDA)
  })

  it('sends no position without one, or without a signed-in user', () => {
    expect(mcpHeaders('token', ADDRESS)).not.toHaveProperty(
      'X-AgrospAI-User-Location'
    )
    expect(mcpHeaders('token', undefined, LLEIDA)).toEqual({
      Authorization: 'Bearer token'
    })
  })
})
