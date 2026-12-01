import { Trans, useLingui } from '@lingui/react'
import { i18n } from '../../../i18n/index'
import PreviewLoader from './PreviewLoader'
import { Component, lazy, ReactNode, Suspense, useState } from 'react'
import { getFileKind, PreviewFile } from './fileTypes'
import { usePreviewUrl } from './usePreviewFile'
import styles from './index.module.css'
const HtmlViewer = lazy(() => import('./HtmlViewer'))
const PdfViewer = lazy(() => import('./PdfViewer'))
const TextViewer = lazy(() => import('./TextViewer'))
const ArchiveViewer = lazy(() => import('./ArchiveViewer'))

class PreviewBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    return this.state.failed ? (
      <p role="alert">
        <Trans id="Unable to preview this file. Use Download to save it." />
      </p>
    ) : (
      this.props.children
    )
  }
}

function Preview({ file, depth }: { file: PreviewFile; depth: number }) {
  useLingui()

  const kind = getFileKind(file.name, file.type || file.blob?.type)
  const url = usePreviewUrl(file)
  const [failed, setFailed] = useState(false)
  if (failed)
    return (
      <p role="alert">
        {i18n._('Unable to display this file. Use Download to save it.')}
      </p>
    )
  if (kind === 'html') return <HtmlViewer file={file} />
  if (kind === 'archive') return <ArchiveViewer file={file} depth={depth} />
  if (kind === 'csv' || kind === 'json' || kind === 'text')
    return <TextViewer file={file} kind={kind} />
  if (kind === 'unsupported')
    return (
      <p>
        {i18n._(
          'Preview is unavailable for this file type. Use Download to save the file.'
        )}
      </p>
    )
  if (!url) return <PreviewLoader message={i18n._('Loading preview…')} />
  if (kind === 'image')
    return (
      <img
        className={styles.image}
        src={url}
        alt={file.name}
        onError={() => setFailed(true)}
      />
    )
  if (kind === 'pdf') return <PdfViewer file={file} />
  // Ogg can contain audio, video, or both. A video element plays either when
  // the provider does not supply an explicit audio MIME type.
  return (
    <>
      {kind === 'audio' ? (
        <audio
          controls
          preload="metadata"
          onError={() => setFailed(true)}
          src={url}
          aria-label={file.name}
        />
      ) : (
        <video
          className={styles.video}
          controls
          preload="metadata"
          onError={() => setFailed(true)}
          src={url}
          aria-label={file.name}
        />
      )}
    </>
  )
}

export default function FilePreview({
  file,
  depth = 0
}: {
  file: PreviewFile
  depth?: number
}) {
  useLingui()

  return (
    <PreviewBoundary key={file.name}>
      <Suspense
        fallback={<PreviewLoader message={i18n._('Loading preview…')} />}
      >
        <Preview file={file} depth={depth} />
      </Suspense>
    </PreviewBoundary>
  )
}
