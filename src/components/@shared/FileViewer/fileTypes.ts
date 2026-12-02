export const PREVIEW_LIMITS = {
  textBytes: 2 * 1024 * 1024,
  jsonBytes: 5 * 1024 * 1024,
  archiveBytes: 50 * 1024 * 1024,
  extractedBytes: 100 * 1024 * 1024,
  entries: 10000,
  depth: 3,
  timeoutMs: 30000,
  csvRows: 10000,
  columns: 200,
  pageSize: 100
}

export type FileKind =
  | 'csv'
  | 'json'
  | 'text'
  | 'html'
  | 'pdf'
  | 'image'
  | 'video'
  | 'audio'
  | 'archive'
  | 'unsupported'
export interface PreviewFile {
  name: string
  url?: string
  blob?: Blob
  size?: number
  type?: string
  cacheKey?: string
}

export function getFileKind(name: string, mime = ''): FileKind {
  const lower = name.toLowerCase()
  if (/\.(zip|tar|tar\.gz|tar\.bz2|tar\.xz)$/.test(lower)) return 'archive'
  const extension = lower.split('.').pop()
  if (extension === 'html' || extension === 'htm') return 'html'
  if (extension === 'csv') return 'csv'
  if (extension === 'json') return 'json'
  if (extension === 'txt' || extension === 'log') return 'text'
  if (extension === 'pdf') return 'pdf'
  if (['png', 'jpg', 'jpeg', 'gif'].includes(extension)) return 'image'
  if (['mp4', 'webm'].includes(extension)) return 'video'
  if (extension === 'ogg') return mime.startsWith('audio/') ? 'audio' : 'video'
  return 'unsupported'
}

export function getMimeType(name: string, mime = ''): string {
  const extension = name.toLowerCase().split('.').pop()
  const types = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    pdf: 'application/pdf',
    mp4: 'video/mp4',
    webm: 'video/webm',
    ogg: mime.startsWith('audio/') ? mime : 'video/ogg'
  }
  return types[extension] || 'application/octet-stream'
}

export function isSafeArchivePath(path: string): boolean {
  return (
    Boolean(path) &&
    !/^[\\/]|^[a-z]:/i.test(path) &&
    !Array.from(path).some((character) => character.charCodeAt(0) < 32) &&
    !path
      .replace(/\\/g, '/')
      .split('/')
      .some((part) =>
        ['..', '__proto__', 'constructor', 'prototype'].includes(part)
      )
  )
}
