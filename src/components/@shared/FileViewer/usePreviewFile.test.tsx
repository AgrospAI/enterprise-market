import { clearPreviewCache } from './previewCache'
import { renderHook, waitFor } from '@testing-library/react'
import { readPreview, useObjectUrl, usePreviewText } from './usePreviewFile'

function streamResponse(
  chunks: string[],
  headers: Record<string, string> = {}
) {
  const cancel = jest.fn().mockResolvedValue(undefined)
  const values = chunks.map((chunk) => new TextEncoder().encode(chunk))
  const read = jest
    .fn()
    .mockImplementation(async () =>
      values.length ? { done: false, value: values.shift() } : { done: true }
    )
  return {
    response: {
      ok: true,
      headers: new Headers(headers),
      body: { getReader: () => ({ read, cancel }) }
    } as unknown as Response,
    cancel,
    read
  }
}

describe('preview resources', () => {
  const originalFetch = global.fetch
  afterEach(() => {
    clearPreviewCache()
    global.fetch = originalFetch
    jest.restoreAllMocks()
  })
  it('bounds reading and cancels the stream when Range is ignored', async () => {
    const { response, cancel, read } = streamResponse(['abcdef', 'do not read'])
    global.fetch = jest.fn().mockResolvedValue(response)
    const { signal } = new AbortController()
    const result = await readPreview(
      { name: 'data.zip', url: '/signed' },
      3,
      signal,
      false
    )
    expect(result.blob.size).toBe(3)
    expect(result.truncated).toBe(true)
    expect(read).toHaveBeenCalledTimes(1)
    expect(cancel).toHaveBeenCalled()
    expect(fetch).toHaveBeenCalledWith('/signed', {
      signal,
      headers: { Range: 'bytes=0-3' }
    })
  })
  it('reuses previews across refreshed signed URLs without another request', async () => {
    global.fetch = jest.fn().mockResolvedValue(streamResponse(['abc']).response)
    const { signal } = new AbortController()
    await readPreview(
      { name: 'a.txt', url: '/signed-1', cacheKey: 'account:job:a' },
      100,
      signal,
      false
    )
    const result = await readPreview(
      { name: 'a.txt', url: '/signed-2', cacheKey: 'account:job:a' },
      100,
      signal,
      false
    )
    expect(result.blob.size).toBe(3)
    expect(result.truncated).toBe(false)
    expect(fetch).toHaveBeenCalledTimes(1)
  })
  it('refetches when a larger preview exceeds the cached prefix', async () => {
    global.fetch = jest
      .fn()
      .mockImplementation(async () => streamResponse(['abcdef']).response)
    const file = { name: 'a.txt', url: '/signed' }
    const { signal } = new AbortController()
    await readPreview(file, 3, signal, false)
    await readPreview(file, 100, signal, false)
    expect(fetch).toHaveBeenCalledTimes(2)
  })
  it('never caches aborted requests', async () => {
    const controller = new AbortController()
    global.fetch = jest.fn().mockImplementation(async () => {
      controller.abort()
      return streamResponse(['abc']).response
    })
    const file = { name: 'a.txt', url: '/signed' }
    await expect(
      readPreview(file, 100, controller.signal, false)
    ).rejects.toThrow('Aborted')
    global.fetch = jest.fn().mockResolvedValue(streamResponse(['abc']).response)
    await readPreview(file, 100, new AbortController().signal, false)
    expect(fetch).toHaveBeenCalledTimes(1)
  })
  it('uses the total from Content-Range to report truncation', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValue(
        streamResponse(['abc'], { 'Content-Range': 'bytes 0-2/100' }).response
      )
    expect(
      (
        await readPreview(
          { name: 'a', url: '/file' },
          3,
          new AbortController().signal,
          false
        )
      ).truncated
    ).toBe(true)
  })
  it('reports fetch errors', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: false })
    await expect(
      readPreview({ name: 'a', url: '/file' }, 3, new AbortController().signal)
    ).rejects.toThrow('Failed to load')
  })
  it('aborts pending previews on unmount', async () => {
    global.fetch = jest.fn().mockImplementation(() => new Promise(() => {}))
    const file = { name: 'a.txt', url: '/signed' }
    const { unmount } = renderHook(() => usePreviewText(file, 100))
    const { signal } = (global.fetch as jest.Mock).mock.calls[0][1]
    unmount()
    expect(signal.aborted).toBe(true)
  })
  it('revokes object URLs when the file changes and on unmount', async () => {
    URL.createObjectURL = jest
      .fn()
      .mockReturnValueOnce('blob:first')
      .mockReturnValueOnce('blob:second')
    URL.revokeObjectURL = jest.fn()
    const { result, rerender, unmount } = renderHook(
      ({ blob }) => useObjectUrl(blob),
      { initialProps: { blob: new Blob(['a']) } }
    )
    await waitFor(() => expect(result.current).toBe('blob:first'))
    rerender({ blob: new Blob(['b']) })
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:first')
    unmount()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:second')
  })
})
