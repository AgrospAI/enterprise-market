import { useEffect, useState } from 'react'
import { cachePreview, getCachedPreview } from './previewCache'
import {
  PreviewFile,
  getMimeType,
  getFileKind,
  PREVIEW_LIMITS
} from './fileTypes'

export function useObjectUrl(blob?: Blob): string {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    if (!blob) {
      setUrl(undefined)
      return
    }
    const next = URL.createObjectURL(blob)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [blob])
  return url
}

// Read only the bounded prefix even when a server ignores Range headers.
export async function readPreview(
  file: PreviewFile,
  limit: number,
  signal: AbortSignal,
  decode = true
): Promise<{ text: string; truncated: boolean; blob: Blob }> {
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
  const key = file.cacheKey || file.url
  const cached = !file.blob && getCachedPreview(key, limit)
  if (cached) return { ...cached, text: decode ? await cached.blob.text() : '' }
  let blob: Blob
  let truncated = false
  if (file.blob) {
    truncated = file.blob.size > limit
    blob = file.blob.slice(0, limit)
  } else {
    const response = await fetch(file.url, {
      signal,
      headers: { Range: `bytes=0-${limit}` }
    })
    if (!response.ok) throw new Error('Failed to load file preview.')
    if (!response.body)
      throw new Error('Streaming previews are unavailable in this browser.')
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    try {
      while (size <= limit) {
        const { done, value } = await reader.read()
        if (done) break
        const remaining = limit + 1 - size
        chunks.push(value.slice(0, remaining))
        size += Math.min(value.length, remaining)
      }
      const total =
        response.headers.get('Content-Range')?.split('/')[1] ||
        response.headers.get('Content-Length')
      truncated = size > limit || Number(total) > limit
      blob = new Blob(chunks as BlobPart[]).slice(0, limit)
    } finally {
      await reader.cancel()
    }
  }
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
  if (!file.blob) cachePreview(key, blob, truncated, limit)
  return { text: decode ? await blob.text() : '', truncated, blob }
}

export function usePreviewText(file: PreviewFile, limit: number) {
  const [state, setState] = useState<{
    text?: string
    truncated?: boolean
    error?: string
  }>({})
  useEffect(() => {
    const controller = new AbortController()
    setState({})
    readPreview(file, limit, controller.signal)
      .then(({ text, truncated }) => {
        if (!controller.signal.aborted) setState({ text, truncated })
      })
      .catch((error: Error) => {
        if (!controller.signal.aborted) setState({ error: error.message })
      })
    return () => controller.abort()
  }, [file, limit])
  return state
}

export function usePreviewUrl(file: PreviewFile): string {
  // Override generic archive MIME types so embedded PDF/media works correctly.
  const [blob, setBlob] = useState<Blob>()
  const [remoteReady, setRemoteReady] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    setBlob(undefined)
    setRemoteReady(false)
    if (file.blob) {
      setBlob(
        file.blob.slice(0, file.blob.size, getMimeType(file.name, file.type))
      )
    } else {
      const cached = getCachedPreview(
        file.cacheKey || file.url,
        Number.MAX_SAFE_INTEGER
      )
      if (cached) {
        setBlob(
          cached.blob.slice(
            0,
            cached.blob.size,
            getMimeType(file.name, file.type)
          )
        )
      } else if (getFileKind(file.name) === 'image') {
        readPreview(file, PREVIEW_LIMITS.archiveBytes, controller.signal, false)
          .then(({ blob, truncated }) => {
            if (controller.signal.aborted) return
            if (truncated) setRemoteReady(true)
            else
              setBlob(
                blob.slice(0, blob.size, getMimeType(file.name, file.type))
              )
          })
          .catch(() => {
            if (!controller.signal.aborted) setRemoteReady(true)
          })
      } else {
        // Keep native HTTP range streaming for large media instead of buffering it.
        setRemoteReady(true)
      }
    }
    return () => controller.abort()
  }, [file])
  const objectUrl = useObjectUrl(blob)
  return objectUrl || (remoteReady ? file.url : undefined)
}
