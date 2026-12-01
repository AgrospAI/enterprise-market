import { useLingui } from '@lingui/react'
import { i18n } from '../../../i18n/index'
import PreviewLoader from './PreviewLoader'
import { useEffect, useState } from 'react'
import { PreviewFile, PREVIEW_LIMITS } from './fileTypes'
import { readPreview, useObjectUrl } from './usePreviewFile'
import styles from './index.module.css'

export default function PdfViewer({ file }: { file: PreviewFile }) {
  useLingui()

  const [blob, setBlob] = useState<Blob>()
  const [error, setError] = useState<string>()
  const url = useObjectUrl(blob)
  useEffect(() => {
    const controller = new AbortController()
    readPreview(file, PREVIEW_LIMITS.archiveBytes, controller.signal, false)
      .then(({ blob, truncated }) => {
        if (truncated) throw new Error('PDF exceeds the 50 MB preview limit.')
        if (!controller.signal.aborted)
          setBlob(blob.slice(0, blob.size, 'application/pdf'))
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(err.message)
      })
    return () => controller.abort()
  }, [file])
  if (error)
    return (
      <p role="alert">
        {i18n._(error)}
        {i18n._(' Use Download to save the PDF.')}
      </p>
    )
  if (!url) return <PreviewLoader message={i18n._('Loading PDF…')} />
  return (
    <object
      className={styles.pdf}
      data={url}
      type="application/pdf"
      aria-label={file.name}
    >
      <p>
        {i18n._(
          'Your browser cannot display this PDF. Use Download to save it.'
        )}
      </p>
    </object>
  )
}
