import { useLingui } from '@lingui/react'
import { i18n } from '../../../i18n/index'
import { useEffect } from 'react'
import { useViewerNavigation } from './navigation'
import { PreviewFile, PREVIEW_LIMITS } from './fileTypes'
import { usePreviewText } from './usePreviewFile'
import { buildHtmlDocument, HTML_SANDBOX } from './htmlDocument'
import PreviewLoader from './PreviewLoader'
import styles from './index.module.css'

export default function HtmlViewer({ file }: { file: PreviewFile }) {
  useLingui()

  const { text, truncated, error } = usePreviewText(
    file,
    PREVIEW_LIMITS.textBytes
  )
  const navigation = useViewerNavigation()
  const setControls = navigation?.setControls
  useEffect(() => {
    if (!setControls) return
    setControls({ html: !truncated && !error ? text : undefined })
    return () => setControls({})
  }, [text, truncated, error, setControls])
  if (error)
    return (
      <p role="alert">
        {i18n._(error)}
        {i18n._(' Use Download to save the HTML.')}
      </p>
    )
  if (text === undefined)
    return <PreviewLoader message={i18n._('Loading HTML…')} />
  if (truncated)
    return (
      <p>
        {i18n._(
          'HTML exceeds the 2 MB preview limit. Download the file to view it.'
        )}
      </p>
    )
  return (
    <iframe
      title={file.name}
      className={styles.html}
      sandbox={HTML_SANDBOX}
      referrerPolicy="no-referrer"
      srcDoc={buildHtmlDocument(text)}
    />
  )
}
