import { fireEvent, render, screen, within } from '@testing-library/react'
import ReactModal from 'react-modal'
import FileViewer from './index'
import { openArchive } from './archive'
import { readPreview } from './usePreviewFile'

jest.mock('./archive', () => ({ openArchive: jest.fn() }))
jest.mock('./usePreviewFile', () => ({
  ...jest.requireActual('./usePreviewFile'),
  readPreview: jest.fn(),
  usePreviewText: () => ({ text: 'Preview contents' })
}))

beforeEach(() => {
  jest.clearAllMocks()
  const app = document.createElement('div')
  document.body.appendChild(app)
  ReactModal.setAppElement(app)
  URL.createObjectURL = jest.fn(() => 'blob:download')
  URL.revokeObjectURL = jest.fn()
  ;(readPreview as jest.Mock).mockResolvedValue({
    blob: new Blob(['archive']),
    truncated: false
  })
  ;(openArchive as jest.Mock).mockResolvedValue({
    entries: [
      {
        path: 'reports/nested/output.txt',
        fileName: 'output.txt',
        size: 1234567
      }
    ],
    extract: jest.fn(async () => new File(['Preview contents'], 'output.txt')),
    close: jest.fn()
  })
})
it('keeps archive navigation and downloads in the compact header while only showing document contents below it', async () => {
  const onDownload = jest.fn(async () => {})
  render(
    <FileViewer
      file={{ name: 'outputs.zip', url: '/signed', size: 2000000 }}
      onClose={() => {}}
      onDownload={onDownload}
    />
  )
  fireEvent.click(await screen.findByRole('button', { name: 'reports/' }))
  fireEvent.click(await screen.findByRole('button', { name: 'nested/' }))
  fireEvent.click(await screen.findByRole('button', { name: 'output.txt' }))
  expect(await screen.findByText('Preview contents')).toBeInTheDocument()
  const header = screen.getByRole('banner')
  const path = within(header).getByRole('navigation', { name: 'File path' })
  expect(path).toHaveTextContent('outputs.zip')
  expect(path).toHaveTextContent('output.txt')
  expect(path).not.toHaveTextContent('reports')
  expect(path).not.toHaveTextContent('nested')
  expect(within(header).getByText('1.2 MB')).toBeInTheDocument()
  const downloadFile = within(header).getByRole('link', {
    name: 'Download file'
  })
  expect(downloadFile).toHaveAttribute('download', 'output.txt')
  expect(
    within(header).queryByRole('button', { name: 'Download archive' })
  ).not.toBeInTheDocument()
  expect(onDownload).not.toHaveBeenCalled()
  expect(
    screen.queryByRole('button', { name: 'Close viewer' })
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Back to archive' })
  ).not.toBeInTheDocument()
  fireEvent.click(
    within(path).getByRole('button', { name: 'Show intermediate folders' })
  )
  fireEvent.click(within(path).getByRole('button', { name: 'reports' }))
  expect(
    await screen.findByRole('button', { name: 'nested/' })
  ).toBeInTheDocument()
  expect(
    within(header).getByRole('button', { name: 'Download folder' })
  ).toBeEnabled()
  expect(screen.queryByText('Preview contents')).not.toBeInTheDocument()
})
