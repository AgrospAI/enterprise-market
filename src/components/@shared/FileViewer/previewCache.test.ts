import {
  cachePreview,
  clearPreviewCache,
  getCachedPreview
} from './previewCache'

afterEach(() => {
  clearPreviewCache()
  jest.restoreAllMocks()
})
it('reuses complete files for different preview limits', async () => {
  cachePreview('account:job:file', new Blob(['hello']))
  expect(getCachedPreview('account:job:file', 2)).toMatchObject({
    truncated: true
  })
  const reader = new FileReader()
  const text = new Promise((resolve) => {
    reader.onload = () => resolve(reader.result)
  })
  reader.readAsText(getCachedPreview('account:job:file', 100).blob)
  expect(await text).toBe('hello')
})
it('never treats a cached prefix as a complete file', () => {
  cachePreview('file', new Blob(['hello']), true, 5)
  expect(getCachedPreview('file', 10)).toBeUndefined()
  expect(getCachedPreview('file', 5).truncated).toBe(true)
})
it('expires private output after five minutes', () => {
  const now = jest.spyOn(Date, 'now').mockReturnValue(0)
  cachePreview('file', new Blob(['hello']))
  now.mockReturnValue(300001)
  expect(getCachedPreview('file', 100)).toBeUndefined()
})
it('keeps accounts isolated and supports clearing on account changes', () => {
  cachePreview('accountA:file', new Blob(['private']))
  expect(getCachedPreview('accountB:file', 100)).toBeUndefined()
  clearPreviewCache()
  expect(getCachedPreview('accountA:file', 100)).toBeUndefined()
})
it('bounds entry count and evicts least recently used files', () => {
  for (let i = 0; i < 100; i++) cachePreview(String(i), new Blob(['a']))
  getCachedPreview('0', 10)
  cachePreview('100', new Blob(['b']))
  expect(getCachedPreview('1', 10)).toBeUndefined()
  expect(getCachedPreview('0', 10)).toBeDefined()
})
