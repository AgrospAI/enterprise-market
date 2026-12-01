import { openArchive, validateEntries, ArchiveEntry } from './archive'
import { PREVIEW_LIMITS } from './fileTypes'

jest.mock('comlink', () => ({
  wrap: jest.fn(),
  proxy: (callback: unknown) => callback
}))
const entry: ArchiveEntry = {
  path: 'folder/data.csv',
  fileName: 'data.csv',
  type: 'FILE',
  size: 12
}

describe('archive limits', () => {
  it('keeps only regular files in the flat listing', () => {
    expect(
      validateEntries([
        { ...entry, path: 'folder/', type: 'DIR', size: 0 },
        entry
      ])
    ).toEqual([entry])
  })
  it.each([
    { ...entry, path: '../escape' },
    { ...entry, type: 'SYMBOLIC_LINK' },
    { ...entry, size: -1 },
    { ...entry, size: Number.NaN },
    { ...entry, size: PREVIEW_LIMITS.extractedBytes + 1 }
  ])('rejects unsafe entry %#', (bad) => {
    expect(() => validateEntries([bad])).toThrow()
  })
  it('rejects duplicate paths, too many entries and excessive total output', () => {
    expect(() => validateEntries([entry, entry])).toThrow('duplicate')
    expect(() =>
      validateEntries(Array(PREVIEW_LIMITS.entries + 1).fill(entry))
    ).toThrow('too many')
    expect(() =>
      validateEntries([
        { ...entry, size: PREVIEW_LIMITS.extractedBytes },
        { ...entry, path: 'other', size: 1 }
      ])
    ).toThrow('100 MB')
  })
  it('rejects oversized archives before starting a worker', async () => {
    const file = { size: PREVIEW_LIMITS.archiveBytes + 1 } as File
    await expect(
      openArchive(file, new AbortController().signal)
    ).rejects.toThrow('50 MB')
  })
  it('honors cancellation before starting a worker', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(
      openArchive(new File([], 'test.zip'), controller.signal)
    ).rejects.toThrow('Aborted')
  })
})

describe('archive worker lifecycle', () => {
  const originalWorker = global.Worker
  const terminate = jest.fn()
  let client: {
    open: jest.Mock
    listFiles: jest.Mock
    extractSingleFile: jest.Mock
  }
  beforeEach(() => {
    jest.clearAllMocks()
    global.Worker = jest.fn(() => ({ terminate })) as unknown as typeof Worker
    client = {
      open: jest.fn(async (_file, ready) => ready()),
      listFiles: jest.fn().mockResolvedValue([entry]),
      extractSingleFile: jest
        .fn()
        .mockResolvedValue({ ...entry, fileData: new Uint8Array(entry.size) })
    }
    const { wrap } = jest.requireMock('comlink')
    wrap.mockReturnValue(
      jest.fn((ready) => {
        ready()
        return client
      })
    )
  })
  afterEach(() => {
    global.Worker = originalWorker
    jest.useRealTimers()
  })
  it('terminates on abort and refuses further extraction', async () => {
    const controller = new AbortController()
    const archive = await openArchive(
      new File([], 'test.zip'),
      controller.signal
    )
    controller.abort()
    expect(terminate).toHaveBeenCalledTimes(1)
    await expect(archive.extract(archive.entries[0])).rejects.toThrow('closed')
    expect(client.extractSingleFile).not.toHaveBeenCalled()
  })
  it('terminates a hung worker when the operation times out', async () => {
    jest.useFakeTimers()
    client.listFiles.mockImplementation(() => new Promise(() => {}))
    const opening = openArchive(
      new File([], 'test.zip'),
      new AbortController().signal
    )
    const rejected = expect(opening).rejects.toThrow('timed out')
    await jest.advanceTimersByTimeAsync(PREVIEW_LIMITS.timeoutMs)
    await rejected
    expect(terminate).toHaveBeenCalledTimes(1)
  })
})
