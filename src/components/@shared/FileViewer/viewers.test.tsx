import { i18n } from '../../../i18n/index'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import ReactModal from 'react-modal'
import CsvViewer from './CsvViewer'
import JsonViewer from './JsonViewer'
import FilePreview from './FilePreview'
import FileViewer from './index'
import FileToolbar, { downloadBlob } from './FileToolbar'
import TextViewer from './TextViewer'
import HtmlViewer from './HtmlViewer'
import { usePreviewText, readPreview } from './usePreviewFile'
import PdfViewer from './PdfViewer'

jest.mock('./usePreviewFile', () => ({
  ...jest.requireActual('./usePreviewFile'),
  readPreview: jest.fn(),
  usePreviewText: jest.fn(() => ({ text: '<script>danger()</script>' })),
  usePreviewUrl: () => 'blob:preview'
}))

describe('file viewers', () => {
  beforeEach(() => {
    const app = document.createElement('div')
    document.body.appendChild(app)
    ReactModal.setAppElement(app)
    URL.createObjectURL = jest.fn().mockReturnValue('blob:preview')
    URL.revokeObjectURL = jest.fn()
  })
  it('parses quoted CSV, sorts, switches header mode and paginates', () => {
    const text =
      'name,value\n"A, B",2\n' +
      Array.from({ length: 101 }, (_, i) => `row${i},${i + 3}`).join('\n')
    render(<CsvViewer text={text} />)
    expect(screen.getByText('A, B')).toBeInTheDocument()
    expect(screen.queryByText('row100')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByText('row100')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'value' }))
    expect(screen.getByText('A, B')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('checkbox'))
    expect(screen.getByRole('button', { name: 'Column 1' })).toBeInTheDocument()
  })
  it('expands JSON branches without rendering the entire tree', () => {
    render(<JsonViewer value={{ nested: { secret: '<b>text</b>' } }} />)
    expect(screen.queryByText(/secret:/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'nested (1 key)' }))
    expect(screen.getByText('secret:')).toBeInTheDocument()
    expect(screen.getByText('"<b>text</b>"')).toBeInTheDocument()
  })
  it.each(['image.png', 'movie.mp4', 'sound.ogg', 'unknown.bin'])(
    'renders %s without crashing',
    async (name) => {
      render(<FilePreview file={{ name, url: '/signed' }} />)
      if (name.endsWith('.bin'))
        expect(screen.getByText(/Preview is unavailable/)).toBeInTheDocument()
      else if (name.endsWith('.png'))
        expect(screen.getByRole('img')).toHaveAttribute('src', 'blob:preview')
      else
        expect(screen.getByLabelText(name)).toHaveAttribute(
          'src',
          'blob:preview'
        )
    }
  )
  it('allows report scripts while isolating HTML from the app origin', () => {
    render(<HtmlViewer file={{ name: 'report.html', url: '/signed' }} />)
    const frame = screen.getByTitle('report.html')
    expect(frame).toHaveAttribute('sandbox', 'allow-scripts')
    expect(frame.getAttribute('sandbox')).not.toContain('allow-same-origin')
    expect(frame).toHaveAttribute('referrerPolicy', 'no-referrer')
    expect(frame).toHaveAttribute(
      'srcdoc',
      expect.stringContaining(
        "script-src 'unsafe-inline' 'unsafe-eval' https: blob:"
      )
    )
    expect(frame).toHaveAttribute(
      'srcdoc',
      expect.stringContaining('<script>danger()</script>')
    )
    expect(document.querySelector('script')).toBeNull()
  })
  it('uses the shared spinner while HTML is loading', () => {
    ;(usePreviewText as jest.Mock).mockReturnValueOnce({})
    render(<HtmlViewer file={{ name: 'report.html' }} />)
    expect(screen.getByRole('status')).toHaveTextContent('Loading HTML')
    expect(
      screen.getByRole('status').querySelector('.loader')
    ).toBeInTheDocument()
  })
  it('refuses truncated HTML rather than rendering broken markup', () => {
    ;(usePreviewText as jest.Mock).mockReturnValueOnce({
      text: '<p>',
      truncated: true
    })
    render(<HtmlViewer file={{ name: 'report.html' }} />)
    expect(screen.queryByTitle('report.html')).not.toBeInTheDocument()
    expect(screen.getByText(/HTML exceeds/)).toBeInTheDocument()
  })
  it('switches between JSON tree and raw views and copies JSON', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText }
    })
    render(<JsonViewer value={{ nested: { value: 42 } }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Raw JSON' }))
    expect(
      screen.getByRole('button', { name: 'Tree view' })
    ).toBeInTheDocument()
    expect(screen.getByText(/"value": 42/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Copy JSON' }))
    expect(await screen.findByText('Copied')).toBeInTheDocument()
    expect(writeText).toHaveBeenCalledWith(
      JSON.stringify({ nested: { value: 42 } }, null, 2)
    )
  })
  it('restores the copy icon two seconds after copying', async () => {
    jest.useFakeTimers()
    try {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: jest.fn().mockResolvedValue(undefined) }
      })
      render(<JsonViewer value={{ hello: 'world' }} />)
      fireEvent.click(screen.getByRole('button', { name: 'Copy JSON' }))
      expect(
        await screen.findByRole('button', { name: 'Copied' })
      ).toBeInTheDocument()
      act(() => jest.advanceTimersByTime(1999))
      expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument()
      act(() => jest.advanceTimersByTime(1))
      expect(
        screen.getByRole('button', { name: 'Copy JSON' })
      ).toBeInTheDocument()
      expect(screen.getByRole('status')).toBeEmptyDOMElement()
    } finally {
      jest.useRealTimers()
    }
  })
  it('renders text as data rather than HTML', () => {
    render(<TextViewer file={{ name: 'a.txt', url: '/signed' }} kind="text" />)
    expect(screen.getByText('<script>danger()</script>')).toBeInTheDocument()
  })
  it('prepares PDF bytes with an inline PDF MIME type', async () => {
    ;(readPreview as jest.Mock).mockResolvedValue({
      blob: new Blob(['pdf']),
      truncated: false
    })
    render(<PdfViewer file={{ name: 'a.pdf', url: '/signed' }} />)
    await waitFor(() =>
      expect(screen.getByLabelText('a.pdf')).toHaveAttribute(
        'type',
        'application/pdf'
      )
    )
    const blob = (URL.createObjectURL as jest.Mock).mock.calls[0][0]
    expect(blob.type).toBe('application/pdf')
  })
  it('uses only the compact dialog close control', () => {
    const onClose = jest.fn()
    render(
      <FileViewer
        file={{ name: 'unknown.bin', url: '/signed' }}
        onClose={onClose}
      />
    )
    expect(
      screen.queryByRole('button', { name: 'Close viewer' })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('navigation', { name: 'File path' })
    ).toHaveTextContent('unknown.bin')
    fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })
  it('provides a new-tab action for the HTML document beside its download', async () => {
    render(
      <FileViewer
        file={{ name: 'report.html', url: '/signed', size: 1234567 }}
        onClose={() => {}}
      />
    )
    const link = await screen.findByRole('link', { name: 'Open in new tab' })
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    expect(link).toHaveAttribute('href', 'blob:preview')
    expect(
      screen.getByRole('link', { name: 'Download file' })
    ).toBeInTheDocument()
    expect(screen.getByText('1.2 MB')).toBeInTheDocument()
  })
  it('downloads the selected archive entry using its own object URL', () => {
    render(
      <FileToolbar
        file={{ name: 'dir/entry.txt', blob: new Blob(['entry']) }}
      />
    )
    expect(screen.getByRole('link', { name: 'Download' })).toHaveAttribute(
      'download',
      'entry.txt'
    )
    expect(screen.getByRole('link', { name: 'Download' })).toHaveAttribute(
      'href',
      'blob:preview'
    )
  })
  it.each(['archive', 'folder'])(
    'reuses the icon download action for a parent %s',
    async (kind) => {
      let complete: () => void
      const onDownload = jest.fn(
        () =>
          new Promise<void>((resolve) => {
            complete = resolve
          })
      )
      const file = { name: 'outputs.zip', url: '/signed' }
      render(
        <FileToolbar
          file={file}
          location={{
            file,
            depth: 0,
            parents: [],
            ...(kind === 'folder' ? { folder: 'reports' } : {})
          }}
          onDownload={onDownload}
          controls={{ downloadFolder: onDownload }}
        />
      )
      const button = screen.getByRole('button', { name: `Download ${kind}` })
      expect(button.querySelector('svg')).toBeInTheDocument()
      expect(button).toHaveTextContent('')
      fireEvent.click(button)
      expect(onDownload).toHaveBeenCalledTimes(1)
      expect(button).toBeDisabled()
      expect(button.querySelector('svg')).not.toBeInTheDocument()
      expect(
        screen.getByRole('status', { name: 'Downloading' })
      ).toBeInTheDocument()
      expect(button).toHaveTextContent('')
      await act(async () => complete())
      expect(button).toBeEnabled()
      expect(button.querySelector('svg')).toBeInTheDocument()
      expect(screen.queryByRole('status')).not.toBeInTheDocument()
    }
  )
  it('navigates back to the immediate parent, then returns from the root preview', () => {
    const parent = { file: { name: 'outputs.zip' }, depth: 0, parents: [] }
    const onNavigate = jest.fn()
    const onBack = jest.fn()
    const { rerender } = render(
      <FileToolbar
        file={{ name: 'entry.txt' }}
        location={{ file: { name: 'entry.txt' }, depth: 1, parents: [parent] }}
        onNavigate={onNavigate}
        onBack={onBack}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Go back' }))
    expect(onNavigate).toHaveBeenCalledWith(parent)
    expect(onBack).not.toHaveBeenCalled()
    rerender(
      <FileToolbar
        file={parent.file}
        location={parent}
        onNavigate={onNavigate}
        onBack={onBack}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Go back' }))
    expect(onBack).toHaveBeenCalledTimes(1)
  })
  it('displays download failures', async () => {
    render(
      <FileToolbar
        file={{ name: 'a' }}
        onDownload={async () => {
          throw new Error('offline')
        }}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Download' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Download failed'
    )
  })
  it('releases download object URLs', () => {
    jest.useFakeTimers()
    const click = jest
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {})
    downloadBlob(new Blob(['a']), 'dir/file.txt')
    expect(click).toHaveBeenCalled()
    jest.runOnlyPendingTimers()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview')
    click.mockRestore()
    jest.useRealTimers()
  })
})

test('updates file viewer text, accessible names and plural counts when the locale changes', () => {
  const { unmount } = render(
    <>
      <CsvViewer text={'name,value\nAlice,1'} />
      <JsonViewer value={{ nested: { value: 42 }, list: [1, 2] }} />
    </>
  )
  try {
    expect(
      screen.getByRole('button', { name: 'nested (1 key)' })
    ).toBeInTheDocument()
    act(() => i18n.activate('es'))
    expect(
      screen.getByRole('navigation', { name: 'Páginas del CSV' })
    ).toHaveTextContent('Página 1 de 1')
    expect(
      screen.getByRole('button', { name: 'Copiar JSON' })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'nested (1 clave)' })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'list (2 elementos)' })
    ).toBeInTheDocument()
    expect(screen.getByRole('checkbox')).toHaveAccessibleName(
      'La primera fila contiene encabezados'
    )
    act(() => i18n.activate('de'))
    expect(
      screen.getByRole('navigation', { name: 'CSV-Seiten' })
    ).toHaveTextContent('Seite 1 von 1')
    expect(
      screen.getByRole('button', { name: 'JSON kopieren' })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'list (2 Elemente)' })
    ).toBeInTheDocument()
    act(() => i18n.activate('ca'))
    expect(
      screen.getByRole('navigation', { name: 'Pàgines CSV' })
    ).toHaveTextContent('Pàgina 1 de 1')
    expect(
      screen.getByRole('button', { name: 'Copia el JSON' })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'nested (1 clau)' })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'list (2 elements)' })
    ).toBeInTheDocument()
    act(() => i18n.activate('zh'))
    expect(
      screen.getByRole('navigation', { name: 'CSV 页面' })
    ).toHaveTextContent('第 1 页，共 1 页')
    expect(
      screen.getByRole('button', { name: '复制 JSON' })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'nested（1 个键）' })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'list（2 项）' })
    ).toBeInTheDocument()
  } finally {
    unmount()
    act(() => i18n.activate('en'))
  }
})
