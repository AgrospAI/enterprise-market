import { useState } from 'react'
import FileToolbar, { downloadBlob } from './FileToolbar'
import { Blob as NodeBlob } from 'node:buffer'
import FilePreview from './FilePreview'
import {
  ViewerNavigationContext,
  ViewerLocation,
  ViewerControls
} from './navigation'
import { clearPreviewCache } from './previewCache'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import ArchiveViewer from './ArchiveViewer'
import { openArchive } from './archive'
import { readPreview } from './usePreviewFile'

jest.mock('./FileToolbar', () => ({
  __esModule: true,
  ...jest.requireActual('./FileToolbar'),
  downloadBlob: jest.fn()
}))
jest.mock('./archive', () => ({ openArchive: jest.fn() }))
jest.mock('./usePreviewFile', () => ({
  readPreview: jest.fn(),
  useObjectUrl: (blob) => (blob ? 'blob:entry' : undefined)
}))
jest.mock('./FilePreview', () => ({
  __esModule: true,
  default: ({ file, depth }) => (
    <p>
      Preview {file.name} at depth {depth}
    </p>
  )
}))

function ArchiveHarness({ file }) {
  const [location, setLocation] = useState<ViewerLocation>({
    file,
    depth: 0,
    parents: []
  })
  const [controls, setControls] = useState<ViewerControls>({})
  const navigate = (next: ViewerLocation) => {
    setControls({})
    setLocation(next)
  }
  return (
    <ViewerNavigationContext.Provider
      value={{ location, navigate, setControls }}
    >
      <FileToolbar
        file={location.file}
        location={location}
        onNavigate={navigate}
        rootFile={file}
        controls={controls}
      />
      {location.file === file ? (
        <ArchiveViewer file={file} depth={0} />
      ) : (
        <FilePreview file={location.file} depth={location.depth} />
      )}
    </ViewerNavigationContext.Provider>
  )
}

describe('archive browsing', () => {
  const file = { name: 'results.tar.gz', url: '/signed' }
  const close = jest.fn()
  const extract = jest.fn()
  beforeEach(() => {
    jest.clearAllMocks()
    clearPreviewCache()
    ;(readPreview as jest.Mock).mockResolvedValue({
      blob: new Blob(['archive']),
      truncated: false
    })
    ;(openArchive as jest.Mock).mockResolvedValue({
      entries: [{ path: 'folder/output.txt', fileName: 'output.txt', size: 5 }],
      extract,
      close
    })
    extract.mockResolvedValue(new File(['hello'], 'output.txt'))
  })
  it('browses folders, previews a file, and returns through the collapsed breadcrumb', async () => {
    render(<ArchiveHarness file={file} />)
    fireEvent.click(await screen.findByRole('button', { name: 'folder/' }))
    expect(
      screen.getByRole('button', { name: 'Download folder' })
    ).toBeEnabled()
    expect(
      screen.queryByRole('link', { name: 'Download archive' })
    ).not.toBeInTheDocument()
    const entryButton = await screen.findByRole('button', {
      name: 'output.txt'
    })
    expect(entryButton).toHaveTextContent(/^output.txt$/)
    fireEvent.click(entryButton)
    expect(
      await screen.findByText('Preview folder/output.txt at depth 1')
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Download file' })).toHaveAttribute(
      'download',
      'output.txt'
    )
    expect(
      screen.queryByRole('button', { name: 'folder' })
    ).not.toBeInTheDocument()
    fireEvent.click(
      screen.getByRole('button', { name: 'Show intermediate folders' })
    )
    fireEvent.click(screen.getByRole('button', { name: 'folder' }))
    expect(
      await screen.findByRole('button', { name: 'output.txt' })
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'results.tar.gz' }))
    expect(
      await screen.findByRole('button', { name: 'folder/' })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Download folder' })
    ).not.toBeInTheDocument()
    expect(extract).toHaveBeenCalledTimes(1)
  })
  it('downloads the selected folder as a ZIP from the header action', async () => {
    extract.mockResolvedValue(new NodeBlob(['hello']))
    render(<ArchiveHarness file={file} />)
    fireEvent.click(await screen.findByRole('button', { name: 'folder/' }))
    fireEvent.click(screen.getByRole('button', { name: 'Download folder' }))
    await waitFor(() =>
      expect(downloadBlob).toHaveBeenCalledWith(expect.any(Blob), 'folder.zip')
    )
    expect(extract).toHaveBeenCalledTimes(1)
    expect(
      screen.getByRole('button', { name: 'Download folder' })
    ).toBeEnabled()
  })
  it('aborts reads and terminates the worker when closed', async () => {
    const { unmount } = render(<ArchiveViewer file={file} depth={0} />)
    await screen.findByRole('button', { name: 'folder/' })
    const signal = (readPreview as jest.Mock).mock.calls[0][2]
    unmount()
    expect(signal.aborted).toBe(true)
    expect(close).toHaveBeenCalled()
  })
  it('stops recursive archives before opening another worker', () => {
    render(<ArchiveViewer file={file} depth={3} />)
    expect(screen.getByText(/nesting limit reached/)).toBeInTheDocument()
    expect(openArchive).not.toHaveBeenCalled()
  })
  it('provides a download fallback for corrupt archives', async () => {
    ;(openArchive as jest.Mock).mockRejectedValue(new Error('Corrupt archive'))
    render(<ArchiveViewer file={file} depth={0} />)
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Corrupt archive'
    )
  })
  it('rejects a large archive before loading the worker', async () => {
    ;(readPreview as jest.Mock).mockResolvedValue({
      blob: new Blob(),
      truncated: true
    })
    render(<ArchiveViewer file={file} depth={0} />)
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('50 MB')
    )
    expect(openArchive).not.toHaveBeenCalled()
  })
})
