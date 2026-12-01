import { ArchiveEntry } from './archive'
import { isSafeArchivePath, PREVIEW_LIMITS } from './fileTypes'

export function normalizeArchivePath(path: string): string {
  return path
    .replace(/\\/g, '/')
    .split('/')
    .filter((part) => part && part !== '.')
    .join('/')
}
export interface DirectoryItem {
  path: string
  name: string
  folder: boolean
  size: number
  entry?: ArchiveEntry
}
export function listDirectory(
  entries: ArchiveEntry[],
  folder = '',
  directories: string[] = []
): DirectoryItem[] {
  const prefix = folder ? `${folder}/` : ''
  const children = new Map<string, DirectoryItem>()
  for (const entry of entries) {
    const path = normalizeArchivePath(entry.path)
    if (!path.startsWith(prefix)) continue
    const rest = path.slice(prefix.length)
    if (!rest) continue
    const name = rest.split('/')[0]
    const childPath = prefix + name
    const isFolder = rest.includes('/')
    const item = children.get(childPath) || {
      path: childPath,
      name,
      folder: isFolder,
      size: 0,
      entry: isFolder ? undefined : entry
    }
    item.size += entry.size
    children.set(childPath, item)
  }
  for (const directory of directories) {
    const path = normalizeArchivePath(directory)
    if (!path.startsWith(prefix)) continue
    const name = path.slice(prefix.length).split('/')[0]
    if (name && !children.has(prefix + name))
      children.set(prefix + name, {
        path: prefix + name,
        name,
        folder: true,
        size: 0
      })
  }
  return [...children.values()].sort(
    (a, b) =>
      Number(b.folder) - Number(a.folder) ||
      a.name.localeCompare(b.name, undefined, { numeric: true })
  )
}

export async function zipArchiveFolder(
  archive: {
    entries: ArchiveEntry[]
    directories?: string[]
    extract: (entry: ArchiveEntry) => Promise<Blob>
  },
  folder: string,
  signal: AbortSignal
): Promise<Blob> {
  const checkAborted = () => {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
  }
  checkAborted()
  if (!folder || !isSafeArchivePath(folder))
    throw new Error('Invalid folder path.')
  const { zip } = await import('fflate')
  const prefix = `${normalizeArchivePath(folder)}/`
  const name = folder.split('/').pop()
  const files: Record<string, Uint8Array> = Object.create(null)
  files[`${name}/`] = new Uint8Array()
  let total = 0
  for (const entry of archive.entries) {
    const path = normalizeArchivePath(entry.path)
    if (!path.startsWith(prefix)) continue
    checkAborted()
    if (!isSafeArchivePath(path)) throw new Error('Invalid folder entry.')
    const blob = await archive.extract(entry)
    checkAborted()
    total += blob.size
    if (total > PREVIEW_LIMITS.extractedBytes)
      throw new Error('Folder exceeds the 100 MB extracted size limit.')
    files[`${name}/${path.slice(prefix.length)}`] = new Uint8Array(
      await blob.arrayBuffer()
    )
  }
  for (const directory of archive.directories || []) {
    const path = normalizeArchivePath(directory)
    if (path.startsWith(prefix) && isSafeArchivePath(path))
      files[`${name}/${path.slice(prefix.length)}/`] = new Uint8Array()
  }
  checkAborted()
  return new Promise((resolve, reject) => {
    const task: { cancel?: () => void } = {}
    const abort = () => {
      task.cancel?.()
      reject(new DOMException('Aborted', 'AbortError'))
    }
    signal.addEventListener('abort', abort, { once: true })
    task.cancel = zip(files, { level: 0 }, (error, data) => {
      signal.removeEventListener('abort', abort)
      if (error) reject(error)
      else if (signal.aborted) reject(new DOMException('Aborted', 'AbortError'))
      else
        resolve(
          new Blob([data as Uint8Array<ArrayBuffer>], {
            type: 'application/zip'
          })
        )
    })
  })
}
