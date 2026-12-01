import { Asset } from 'src/@types/Asset'

export interface AquariusQueryResult {
  results?: Asset[]
  totalResults?: number
  aggregations?: unknown
}

export function getQueryResult(
  responseData: unknown
): AquariusQueryResult | undefined {
  // Older nodes return [AquariusQueryResult], while newer Elasticsearch
  // nodes return arrays of DDOs grouped by schema (including [] when empty).
  if (Array.isArray(responseData)) {
    const groups = responseData.filter(
      (item) => item && typeof item === 'object' && 'results' in item
    )
    if (groups.length > 0) {
      const normalized = groups.map(getQueryResult)
      if (normalized.length === 1) return normalized[0]
      return {
        results: normalized.flatMap((group) => group?.results || []),
        totalResults: normalized.reduce(
          (total, group) => total + (group?.totalResults || 0),
          0
        )
      }
    }
    const results = responseData.flat().filter((asset) => asset?.id) as Asset[]
    return { results, totalResults: results.length }
  }

  if (!responseData || typeof responseData !== 'object') return undefined

  const response = responseData as AquariusQueryResult
  if (!Array.isArray(response.results)) return response

  // Some nodes wrap per-schema query results in an outer paginated response.
  const normalized = getQueryResult(response.results)
  return {
    ...response,
    results: normalized.results,
    totalResults: response.totalResults ?? normalized.totalResults
  }
}
