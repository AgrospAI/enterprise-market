import { getFileKind, getMimeType, isSafeArchivePath } from './fileTypes'

describe('file dispatch', () => {
  it.each([
    ['CSV', 'csv'],
    ['json', 'json'],
    ['txt', 'text'],
    ['pdf', 'pdf'],
    ['png', 'image'],
    ['jpg', 'image'],
    ['jpeg', 'image'],
    ['gif', 'image'],
    ['mp4', 'video'],
    ['webm', 'video'],
    ['ogg', 'video'],
    ['zip', 'archive'],
    ['tar', 'archive'],
    ['tar.gz', 'archive'],
    ['tar.bz2', 'archive'],
    ['tar.xz', 'archive'],
    ['html', 'html'],
    ['HTM', 'html'],
    ['bin', 'unsupported']
  ])('dispatches %s', (extension, expected) => {
    expect(getFileKind(`result.${extension}`)).toBe(expected)
  })
  it('uses the Ogg container MIME type', () => {
    expect(getFileKind('sound.ogg', 'audio/ogg')).toBe('audio')
    expect(getFileKind('movie.ogg', 'video/ogg')).toBe('video')
    expect(getMimeType('report.PDF', 'application/octet-stream')).toBe(
      'application/pdf'
    )
  })
  it.each([
    '../secret',
    '/absolute',
    'C:\\file',
    'dir\\..\\secret',
    '__proto__/x',
    'x/constructor',
    'x\u0000y'
  ])('rejects unsafe path %s', (path) => {
    expect(isSafeArchivePath(path)).toBe(false)
  })
  it('allows ordinary archive paths', () => {
    expect(isSafeArchivePath('./results/data.csv')).toBe(true)
  })
})
