import { getQueryResult } from './searchResponse'

const assets = [{ id: 'did:ope:dataset' }, { id: 'did:ope:algorithm' }]

describe('metadata search response compatibility', () => {
  test('reads the local node grouped DDO arrays', () => {
    expect(getQueryResult([[assets[0]], [assets[1]]])).toEqual({
      results: assets,
      totalResults: 2
    })
  })

  test.each([{ response: [] }, { response: [[]] }])(
    'normalizes empty node results: %j',
    ({ response }) => {
      expect(getQueryResult(response)).toEqual({ results: [], totalResults: 0 })
    }
  )

  test('preserves totals and aggregations from Aquarius responses', () => {
    const response = { results: assets, totalResults: 42, aggregations: {} }
    expect(getQueryResult(response)).toEqual(response)
    expect(getQueryResult([response])).toEqual(response)
  })

  test('unwraps paginated schema results returned by the local node', () => {
    expect(
      getQueryResult({
        results: [{ results: assets, totalResults: 28 }],
        totalResults: 28,
        aggregations: { types: {} }
      })
    ).toEqual({
      results: assets,
      totalResults: 28,
      aggregations: { types: {} }
    })
  })

  test('combines schema groups while preserving their full result totals', () => {
    expect(
      getQueryResult({
        results: [
          { results: [assets[0]], totalResults: 20 },
          { results: [assets[1]], totalResults: 8 }
        ]
      })
    ).toEqual({ results: assets, totalResults: 28 })
  })
})
