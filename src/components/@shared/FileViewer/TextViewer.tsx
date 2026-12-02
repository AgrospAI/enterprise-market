import { useLingui } from '@lingui/react'
import { i18n } from '../../../i18n/index'
import PreviewLoader from './PreviewLoader'
import { lazy, Suspense, useMemo } from 'react'
import { PreviewFile, PREVIEW_LIMITS } from './fileTypes'
import { usePreviewText } from './usePreviewFile'
const JsonViewer = lazy(() => import('./JsonViewer'))
const CsvViewer = lazy(() => import('./CsvViewer'))

export default function TextViewer({
  file,
  kind
}: {
  file: PreviewFile
  kind: 'text' | 'csv' | 'json'
}) {
  useLingui()

  const { text, truncated, error } = usePreviewText(
    file,
    kind === 'json' ? PREVIEW_LIMITS.jsonBytes : PREVIEW_LIMITS.textBytes
  )
  const json = useMemo(() => {
    if (kind !== 'json' || text === undefined || truncated) return undefined
    try {
      return { value: JSON.parse(text) }
    } catch {
      return { error: 'Invalid JSON. Showing the original text.' }
    }
  }, [kind, text, truncated])
  if (error)
    return (
      <p role="alert">
        {i18n._(error)}
        {i18n._(' Use Download to save the file.')}
      </p>
    )
  if (text === undefined)
    return <PreviewLoader message={i18n._('Loading preview…')} />
  if (kind === 'json' && truncated)
    return (
      <p role="status">
        {i18n._(
          'JSON exceeds the 5 MB preview limit. Download the file to view it.'
        )}
      </p>
    )
  return (
    <>
      {truncated && (
        <p role="status">
          {i18n._(
            'Partial preview: only the first 2 MB are shown. The last row or line may be incomplete.'
          )}
        </p>
      )}
      {json?.error && <p role="alert">{i18n._(json.error)}</p>}
      {kind === 'csv' ? (
        <Suspense
          fallback={<PreviewLoader message={i18n._('Loading table…')} />}
        >
          <CsvViewer text={text} />
        </Suspense>
      ) : kind === 'json' && json && !json.error ? (
        <Suspense
          fallback={<PreviewLoader message={i18n._('Loading JSON…')} />}
        >
          <JsonViewer value={json.value} />
        </Suspense>
      ) : (
        <pre>{text}</pre>
      )}
    </>
  )
}
