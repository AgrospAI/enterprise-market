import { useLingui } from '@lingui/react'
import { i18n } from '../../../i18n/index'
import { useMemo, useState } from 'react'
import { filesize } from 'filesize'
import Button from '@shared/atoms/Button'
import buttonStyles from '@shared/atoms/Button/index.module.css'
import ViewerIcon from './ViewerIcon'
import Loader from '@shared/atoms/Loader'
import Breadcrumb from './Breadcrumb'
import { getFileKind, PreviewFile } from './fileTypes'
import { useObjectUrl } from './usePreviewFile'
import { ViewerControls, ViewerLocation } from './navigation'
import { buildHtmlTabDocument } from './htmlDocument'
import styles from './index.module.css'

export const formatFileSize = (size: number) =>
  filesize(size, { base: 10, round: 1 }) as string

export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name.split(/[\\/]/).pop() || 'download'
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function DownloadAction({
  file,
  label,
  onDownload,
  disabled = false
}: {
  file: PreviewFile
  label: string
  onDownload?: () => Promise<void>
  disabled?: boolean
}) {
  useLingui()

  const url = useObjectUrl(file.blob)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  return (
    <>
      {onDownload || disabled ? (
        <Button
          style="outlined"
          className={styles.iconButton}
          size="small"
          type="button"
          disabled={busy || disabled}
          title={label}
          aria-label={label}
          onClick={async () => {
            setBusy(true)
            setError(undefined)
            try {
              await onDownload()
            } catch {
              setError('Download failed. Please try again.')
            } finally {
              setBusy(false)
            }
          }}
        >
          {busy ? (
            <span
              role="status"
              aria-label={i18n._('Downloading')}
              className={styles.iconLoading}
            >
              <Loader noMargin />
            </span>
          ) : (
            <ViewerIcon name="download" />
          )}
        </Button>
      ) : (
        <a
          className={`${buttonStyles.button} ${buttonStyles.small} ${styles.iconButton}`}
          href={url || file.url}
          download={file.name.split(/[\\/]/).pop()}
          title={label}
          aria-label={label}
        >
          <ViewerIcon name="download" />
        </a>
      )}
      {error && (
        <span role="alert">{i18n._('Download failed. Please try again.')}</span>
      )}
    </>
  )
}

export default function FileToolbar({
  file,
  onDownload,
  location,
  onNavigate,
  onBack,
  rootFile,
  controls = {}
}: {
  file: PreviewFile
  onDownload?: () => Promise<void>
  location?: ViewerLocation
  onNavigate?: (location: ViewerLocation) => void
  onBack?: () => void
  rootFile?: PreviewFile
  controls?: ViewerControls
}) {
  useLingui()

  const isChild = location && location.parents.length > 0
  const isArchive = getFileKind((rootFile || file).name) === 'archive'
  const htmlBlob = useMemo(
    () =>
      controls.html === undefined
        ? undefined
        : new Blob([buildHtmlTabDocument(controls.html)], {
            type: 'text/html;charset=utf-8'
          }),
    [controls.html]
  )
  const htmlUrl = useObjectUrl(htmlBlob)
  const size = controls.size ?? file.size ?? file.blob?.size
  return (
    <div className={styles.toolbar}>
      {location && (
        <Button
          type="button"
          style="text"
          size="small"
          className={`${styles.iconButton} ${styles.backButton}`}
          aria-label={i18n._('Go back')}
          title={i18n._('Go back')}
          disabled={!isChild && !onBack}
          onClick={() =>
            isChild
              ? onNavigate?.(location.parents[location.parents.length - 1])
              : onBack?.()
          }
        >
          <ViewerIcon name="back" />
        </Button>
      )}
      {location ? (
        <Breadcrumb location={location} onNavigate={onNavigate} />
      ) : (
        <strong>{file.name}</strong>
      )}
      {size !== undefined && (
        <span className={styles.fileSize}>{formatFileSize(size)}</span>
      )}
      <div className={styles.headerActions}>
        {location?.folder ? (
          <DownloadAction
            file={{ name: `${location.folder.split('/').pop()}.zip` }}
            label={i18n._('Download folder')}
            onDownload={controls.downloadFolder}
            disabled={!controls.downloadFolder}
          />
        ) : (
          <DownloadAction
            file={file}
            label={
              !location
                ? i18n._('Download')
                : !isChild && isArchive
                ? i18n._('Download archive')
                : i18n._('Download file')
            }
            onDownload={!isChild ? onDownload : undefined}
          />
        )}
        {getFileKind(file.name) === 'html' &&
          !location?.folder &&
          (htmlUrl ? (
            <a
              className={`${buttonStyles.button} ${buttonStyles.small} ${styles.iconButton}`}
              href={htmlUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={i18n._('Open in new tab')}
              title={i18n._('Open in new tab')}
            >
              <ViewerIcon name="external" />
            </a>
          ) : (
            <Button
              type="button"
              style="outlined"
              size="small"
              className={styles.iconButton}
              aria-label={i18n._('Open in new tab')}
              title={i18n._('Open in new tab')}
              disabled
            >
              <ViewerIcon name="external" />
            </Button>
          ))}
      </div>
    </div>
  )
}
