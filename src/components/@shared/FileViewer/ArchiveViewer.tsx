import { useLingui } from '@lingui/react'
import { i18n } from '../../../i18n/index'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Button from '@shared/atoms/Button'
import { cachePreview, getCachedPreview } from './previewCache'
import PreviewLoader from './PreviewLoader'
import { openArchive, ArchiveEntry } from './archive'
import { PreviewFile, PREVIEW_LIMITS } from './fileTypes'
import { readPreview } from './usePreviewFile'
import { downloadBlob, formatFileSize } from './FileToolbar'
import { useViewerNavigation } from './navigation'
import {
  DirectoryItem,
  listDirectory,
  zipArchiveFolder
} from './archiveFolders'
import styles from './index.module.css'

export default function ArchiveViewer({
  file,
  depth
}: {
  file: PreviewFile
  depth: number
}) {
  useLingui()

  const navigation = useViewerNavigation()
  const folder = navigation?.location.folder || ''
  const setControls = navigation?.setControls
  const [archive, setArchive] =
    useState<Awaited<ReturnType<typeof openArchive>>>()
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [page, setPage] = useState(0)
  const request = useRef<AbortController>()
  useEffect(() => {
    if (depth >= PREVIEW_LIMITS.depth) return
    const controller = new AbortController()
    request.current = controller
    let opened: Awaited<ReturnType<typeof openArchive>>
    async function load() {
      try {
        const { blob, truncated } = await readPreview(
          file,
          PREVIEW_LIMITS.archiveBytes,
          controller.signal,
          false
        )
        if (truncated)
          throw new Error('Archive exceeds the 50 MB preview limit.')
        opened = await openArchive(
          new File([blob], file.name),
          controller.signal
        )
        if (controller.signal.aborted) {
          opened.close()
          return
        }
        setArchive(opened)
      } catch (err) {
        if (!controller.signal.aborted) setError((err as Error).message)
      }
    }
    load()
    return () => {
      controller.abort()
      opened?.close()
    }
  }, [file, depth])
  useEffect(() => {
    setPage(0)
    setError(undefined)
  }, [folder])
  const items = useMemo(
    () =>
      archive
        ? listDirectory(archive.entries, folder, archive.directories)
        : [],
    [archive, folder]
  )
  const downloadFolder = useCallback(async () => {
    const { signal } = request.current
    const blob = await zipArchiveFolder(archive, folder, signal)
    if (!signal.aborted) downloadBlob(blob, `${folder.split('/').pop()}.zip`)
  }, [archive, folder])
  useEffect(() => {
    if (!setControls) return
    setControls(
      folder && archive
        ? {
            downloadFolder,
            size: items.reduce((sum, item) => sum + item.size, 0)
          }
        : {}
    )
    return () => setControls({})
  }, [folder, archive, items, downloadFolder, setControls])
  async function extract(entry: ArchiveEntry) {
    const cacheKey = file.cacheKey || file.url
    const entryKey = cacheKey && JSON.stringify([cacheKey, entry.path])
    const cached =
      entryKey && getCachedPreview(entryKey, Number.MAX_SAFE_INTEGER)
    const blob = cached ? cached.blob : await archive.extract(entry)
    if (entryKey && !cached) cachePreview(entryKey, blob)
    return { name: entry.path, blob, cacheKey: entryKey, size: entry.size }
  }
  async function select(item: DirectoryItem) {
    if (!navigation) return
    const { location, navigate } = navigation
    if (item.folder) {
      navigate({
        ...location,
        folder: item.path,
        parents: [...location.parents, location]
      })
      return
    }
    setBusy(true)
    setError(undefined)
    try {
      const next = await extract(item.entry)
      if (!request.current.signal.aborted)
        navigate({
          file: next,
          depth: depth + 1,
          parents: [...location.parents, location]
        })
    } catch (err) {
      if (!request.current.signal.aborted) setError((err as Error).message)
    } finally {
      if (!request.current.signal.aborted) setBusy(false)
    }
  }
  if (depth >= PREVIEW_LIMITS.depth)
    return (
      <p>
        {i18n._(
          'Archive nesting limit reached. Download this archive to open it.'
        )}
      </p>
    )
  return (
    <>
      {error && (
        <p role="alert">
          {i18n._(error)}
          {i18n._(' Use Download to save the archive.')}
        </p>
      )}
      {!archive && !error && (
        <PreviewLoader message={i18n._('Opening archive…')} />
      )}
      {busy && <PreviewLoader message={i18n._('Extracting file…')} />}
      {archive && (
        <>
          {items.length === 0 && (
            <p>{i18n._('This folder contains no files.')}</p>
          )}
          <ul
            className={styles.archiveList}
            aria-label={i18n._('Archive contents')}
          >
            {items
              .slice(
                page * PREVIEW_LIMITS.pageSize,
                (page + 1) * PREVIEW_LIMITS.pageSize
              )
              .map((item) => (
                <li key={item.path}>
                  <Button
                    style="text"
                    size="small"
                    type="button"
                    disabled={busy}
                    onClick={() => select(item)}
                  >
                    {item.name}
                    {item.folder ? '/' : ''}
                  </Button>
                  <span className={styles.fileSize}>
                    {formatFileSize(item.size)}
                  </span>
                </li>
              ))}
          </ul>
          {items.length > PREVIEW_LIMITS.pageSize && (
            <nav aria-label={i18n._('Archive pages')}>
              <Button
                style="outlined"
                size="small"
                type="button"
                disabled={page === 0 || busy}
                onClick={() => setPage(page - 1)}
              >
                {i18n._('Previous')}
              </Button>
              {i18n._('Page {page}', { page: page + 1 })}
              <Button
                style="outlined"
                size="small"
                type="button"
                disabled={
                  (page + 1) * PREVIEW_LIMITS.pageSize >= items.length || busy
                }
                onClick={() => setPage(page + 1)}
              >
                {i18n._('Next')}
              </Button>
            </nav>
          )}
        </>
      )}
    </>
  )
}
