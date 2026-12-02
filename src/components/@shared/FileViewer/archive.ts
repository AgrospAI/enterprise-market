import { wrap, proxy } from 'comlink'
import { isSafeArchivePath, PREVIEW_LIMITS } from './fileTypes'

export interface ArchiveEntry {
  path: string
  size: number
  type: string
  fileName: string
  fileData?: ArrayBuffer
}
interface ArchiveWorker {
  open: (file: File, ready: () => void) => Promise<void>
  listFiles: () => Promise<ArchiveEntry[]>
  extractSingleFile: (path: string) => Promise<ArchiveEntry>
}

export function validateEntries(entries: ArchiveEntry[]): ArchiveEntry[] {
  if (entries.length > PREVIEW_LIMITS.entries)
    throw new Error('Archive has too many entries.')
  let total = 0
  const paths = new Set<string>()
  for (const entry of entries) {
    if (!isSafeArchivePath(entry.path))
      throw new Error('Archive contains an unsafe path.')
    if (!['FILE', 'DIR', 'DIRECTORY'].includes(entry.type))
      throw new Error('Archive contains unsupported links or special entries.')
    if (!Number.isSafeInteger(entry.size) || entry.size < 0)
      throw new Error('Archive contains an invalid file size.')
    total += entry.size
    if (total > PREVIEW_LIMITS.extractedBytes)
      throw new Error('Archive exceeds the 100 MB extracted size limit.')
    if (paths.has(entry.path))
      throw new Error('Archive contains duplicate paths.')
    paths.add(entry.path)
  }
  return entries.filter((entry) => entry.type === 'FILE')
}

// Use libarchive 2.0.2's worker protocol directly: its public reader builds a
// directory object before validation. Keeping the list flat avoids that step.
export async function openArchive(file: File, signal: AbortSignal) {
  if (file.size > PREVIEW_LIMITS.archiveBytes)
    throw new Error('Archive exceeds the 50 MB preview limit.')
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
  const worker = new Worker('/file-viewer/worker-bundle.js', { type: 'module' })
  let closed = false
  const pending = new Set<(error: Error) => void>()
  const close = () => {
    if (closed) return
    closed = true
    worker.terminate()
    signal.removeEventListener('abort', close)
    for (const reject of pending)
      reject(new Error('Archive operation cancelled or timed out.'))
    pending.clear()
  }
  signal.addEventListener('abort', close, { once: true })
  worker.onerror = close
  async function run<T>(operation: () => Promise<T>): Promise<T> {
    if (closed) throw new Error('Archive is closed.')
    let rejectOperation: (error: Error) => void
    const cancelled = new Promise<never>((_resolve, reject) => {
      rejectOperation = reject
      pending.add(reject)
    })
    const timer = setTimeout(close, PREVIEW_LIMITS.timeoutMs)
    try {
      return await Promise.race([operation(), cancelled])
    } finally {
      clearTimeout(timer)
      pending.delete(rejectOperation)
    }
  }
  try {
    // Constructor callback fires once WASM is ready; Comlink proxies callbacks.
    let ready: () => void
    const initialized = new Promise<void>((resolve) => {
      ready = resolve
    })
    const Remote = wrap<new (callback: () => void) => ArchiveWorker>(worker)
    const client = await run(async () => {
      const instance = await new Remote(proxy(() => ready()))
      await initialized
      await new Promise<void>((resolve, reject) => {
        instance.open(file, proxy(resolve)).catch(reject)
      })
      return instance
    })
    const metadata = await run(() => client.listFiles())
    const entries = validateEntries(metadata)
    return {
      entries,
      directories: metadata
        .filter((entry) => entry.type !== 'FILE')
        .map((entry) => entry.path),
      close,
      extract: async (entry: ArchiveEntry): Promise<File> => {
        const result = await run(() => client.extractSingleFile(entry.path))
        if (!result?.fileData || result.fileData.byteLength !== entry.size) {
          close()
          throw new Error('Invalid extracted file size.')
        }
        return new File([result.fileData], entry.fileName)
      }
    }
  } catch (error) {
    close()
    throw error
  }
}
