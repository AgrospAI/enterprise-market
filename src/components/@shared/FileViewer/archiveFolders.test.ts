import { Blob as NodeBlob } from 'node:buffer'
import { unzipSync, strFromU8 } from 'fflate'
import { ArchiveEntry } from './archive'
import { listDirectory, zipArchiveFolder } from './archiveFolders'

const entries = [
  { path: './reports/nested/a.txt', size: 5 },
  { path: 'reports/b.txt', size: 5 },
  { path: 'reports-other/private.txt', size: 7 },
  { path: 'root.txt', size: 4 }
] as ArchiveEntry[]
it('groups direct children into navigable folders and sums descendant sizes', () => {
  expect(
    listDirectory(entries).map(({ name, size, folder }) => ({
      name,
      size,
      folder
    }))
  ).toEqual([
    { name: 'reports', size: 10, folder: true },
    { name: 'reports-other', size: 7, folder: true },
    { name: 'root.txt', size: 4, folder: false }
  ])
  expect(listDirectory(entries, 'reports').map((item) => item.path)).toEqual([
    'reports/nested',
    'reports/b.txt'
  ])
})
it('includes empty archive directories', () => {
  expect(listDirectory([], '', ['./empty/'])).toEqual([
    { name: 'empty', path: 'empty', size: 0, folder: true }
  ])
})
it('downloads only the selected folder and preserves nested paths in a valid ZIP', async () => {
  const extract = jest.fn(
    async () => new NodeBlob(['hello']) as unknown as Blob
  )
  const blob = await zipArchiveFolder(
    { entries, extract, directories: ['reports/empty/'] },
    'reports',
    new AbortController().signal
  )
  const reader = new FileReader()
  const data = new Promise<ArrayBuffer>((resolve) => {
    reader.onload = () => resolve(reader.result as ArrayBuffer)
  })
  reader.readAsArrayBuffer(blob)
  const contents = unzipSync(new Uint8Array(await data))
  expect(Object.keys(contents).sort()).toEqual([
    'reports/',
    'reports/b.txt',
    'reports/empty/',
    'reports/nested/a.txt'
  ])
  expect(strFromU8(contents['reports/nested/a.txt'])).toBe('hello')
  expect(extract).toHaveBeenCalledTimes(2)
})
it('cancels extraction when the viewer closes', async () => {
  const controller = new AbortController()
  const extract = jest.fn(async () => {
    controller.abort()
    return new NodeBlob(['hello']) as unknown as Blob
  })
  await expect(
    zipArchiveFolder({ entries, extract }, 'reports', controller.signal)
  ).rejects.toThrow('Aborted')
  expect(extract).toHaveBeenCalledTimes(1)
})
it('rejects unsafe folder paths', async () => {
  await expect(
    zipArchiveFolder(
      { entries, extract: jest.fn() },
      '../reports',
      new AbortController().signal
    )
  ).rejects.toThrow('Invalid folder path')
})
