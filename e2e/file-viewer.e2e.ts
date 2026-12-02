/* eslint-disable security/detect-non-literal-fs-filename -- Test server serves only the explicit paths below. */
import { afterAll, beforeAll, expect, it } from 'vitest'
import { chromium, Browser, Page } from 'playwright'
import { createServer, Server } from 'node:http'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ts from 'typescript'
import {
  buildHtmlDocument,
  buildHtmlTabDocument,
  HTML_SANDBOX
} from '../src/components/@shared/FileViewer/htmlDocument'

declare global {
  interface Window {
    openArchive: typeof import('../src/components/@shared/FileViewer/archive').openArchive
  }
}

let server: Server
let browser: Browser
let page: Page

// Exercise the real pinned libarchive worker/WASM and production adapter in a
// browser without requiring a wallet, compute provider, or running marketplace.
beforeAll(async () => {
  const root = resolve('.')
  const modules = new Map([
    ['/archive.js', 'src/components/@shared/FileViewer/archive.ts'],
    ['/fileTypes', 'src/components/@shared/FileViewer/fileTypes.ts']
  ])
  server = createServer((request, response) => {
    const path = request.url || '/'
    try {
      if (path === '/') {
        response.setHeader('Content-Type', 'text/html')
        response.end(
          '<!doctype html><title>Archive viewer test</title><script type="module">import {openArchive} from "/archive.js";window.openArchive=openArchive;</script>'
        )
        return
      }
      if (modules.has(path)) {
        const source = readFileSync(resolve(root, modules.get(path)), 'utf8')
        response.setHeader('Content-Type', 'text/javascript')
        response.end(
          ts.transpileModule(
            source.replace("from 'comlink'", "from '/comlink.mjs'"),
            {
              compilerOptions: {
                module: ts.ModuleKind.ESNext,
                target: ts.ScriptTarget.ES2020
              }
            }
          ).outputText
        )
        return
      }
      if (path === '/comlink.mjs') {
        response.setHeader('Content-Type', 'text/javascript')
        response.end(
          readFileSync(
            resolve(root, 'node_modules/comlink/dist/esm/comlink.mjs')
          )
        )
        return
      }
      if (
        [
          '/file-viewer/worker-bundle.js',
          '/file-viewer/libarchive.wasm'
        ].includes(path)
      ) {
        response.setHeader(
          'Content-Type',
          path.endsWith('.wasm') ? 'application/wasm' : 'text/javascript'
        )
        response.end(
          readFileSync(
            resolve(
              root,
              'node_modules/libarchive.js/dist',
              path.split('/').pop()
            )
          )
        )
        return
      }
      if (
        /^\/sample\.(zip|tar|tar\.gz|tar\.bz2|tar\.xz)$/.test(path) ||
        path === '/unsafe.tar'
      ) {
        response.end(
          readFileSync(resolve(root, 'e2e/fixtures/file-viewer', path.slice(1)))
        )
        return
      }
      response.writeHead(404).end()
    } catch {
      response.writeHead(500).end()
    }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  browser = await chromium.launch({ headless: true })
  page = await browser.newPage()
  const address = server.address() as { port: number }
  await page.goto(`http://127.0.0.1:${address.port}/`)
  await page.waitForFunction(() => Boolean(window.openArchive))
})
afterAll(async () => {
  await browser?.close()
  await new Promise<void>((resolve) => server?.close(() => resolve()))
})

it.each(['zip', 'tar', 'tar.gz', 'tar.bz2', 'tar.xz'])(
  'lists and extracts a real %s archive',
  async (extension) => {
    const result = await page.evaluate(async (suffix) => {
      // Browser loads the transpiled production module through the test server.
      const { openArchive } = window
      const name = `sample.${suffix}`
      const blob = await (await fetch(`/${name}`)).blob()
      const archive = await openArchive(
        new File([blob], name),
        new AbortController().signal
      )
      try {
        return {
          paths: archive.entries.map((entry) => entry.path),
          text: await (await archive.extract(archive.entries[0])).text()
        }
      } finally {
        archive.close()
      }
    }, extension)
    expect(result).toEqual({
      paths: ['folder/data.csv'],
      text: 'name,value\nexample,42\n'
    })
  }
)

it('rejects unsafe paths with the real worker', async () => {
  const message = await page.evaluate(async () => {
    const { openArchive } = window
    const blob = await (await fetch('/unsafe.tar')).blob()
    try {
      await openArchive(
        new File([blob], 'unsafe.tar'),
        new AbortController().signal
      )
      return 'unexpected success'
    } catch (error) {
      return error.message
    }
  })
  expect(message).toMatch(/unsafe path/)
})

it('runs interactive report JavaScript while blocking access to the app', async () => {
  const html = buildHtmlDocument(`
    <button id="increment">Count: 0</button>
    <script>
      let count = 0;
      document.querySelector('#increment').onclick = () => {
        document.querySelector('#increment').textContent = 'Count: ' + (++count);
      };
      try { parent.document.body.dataset.compromised = 'yes'; }
      catch { document.body.dataset.parentBlocked = 'yes'; }
      try { localStorage.setItem('test', 'bad'); }
      catch { document.body.dataset.storageBlocked = 'yes'; }
    </script>
    <script src="https://report-cdn.example/chart.js"></script>
  `)
  await page.route('https://report-cdn.example/chart.js', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: "document.body.dataset.chartLoaded = 'yes';"
    })
  )
  await page.evaluate(
    ({ html, sandbox }) => {
      const frame = document.createElement('iframe')
      frame.id = 'html-report'
      frame.setAttribute('sandbox', sandbox)
      frame.srcdoc = html
      document.body.appendChild(frame)
    },
    { html, sandbox: HTML_SANDBOX }
  )
  try {
    const frame = page.frameLocator('#html-report')
    await frame.locator('#increment').click()
    await frame.locator('#increment').click()
    await page.waitForFunction(
      () => document.querySelector('#html-report') !== null
    )
    expect(await frame.locator('#increment').textContent()).toBe('Count: 2')
    // Web-first waits ensure the external dependency executed, too.
    await frame.locator('body[data-chart-loaded="yes"]').waitFor()
    expect(
      await frame.locator('body').getAttribute('data-parent-blocked')
    ).toBe('yes')
    expect(
      await frame.locator('body').getAttribute('data-storage-blocked')
    ).toBe('yes')
    expect(
      await page.locator('body').getAttribute('data-compromised')
    ).toBeNull()
  } finally {
    await page.locator('#html-report').evaluate((frame) => frame.remove())
    await page.unroute('https://report-cdn.example/chart.js')
  }
})

it('opens an interactive HTML report in a new tab without exposing the app origin or opener', async () => {
  const html = buildHtmlTabDocument(`
    <p id="accents">Résumé, España, à bientôt — 日本語</p>
    <button id="report-action">Run report</button>
    <script>
      document.querySelector('#report-action').onclick = () => {
        document.querySelector('#report-action').textContent = 'Report ready';
      };
      try { parent.document.body.dataset.compromised = 'yes'; }
      catch { document.body.dataset.parentBlocked = 'yes'; }
      try { localStorage.setItem('test', 'bad'); }
      catch { document.body.dataset.storageBlocked = 'yes'; }
    </script>
  `)
  const url = await page.evaluate((source) => {
    const link = document.createElement('a')
    link.id = 'open-report'
    link.textContent = 'Open report'
    link.href = URL.createObjectURL(new Blob([source], { type: 'text/html' }))
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    document.body.appendChild(link)
    return link.href
  }, html)
  const [tab] = await Promise.all([
    page.waitForEvent('popup'),
    page.locator('#open-report').click()
  ])
  try {
    await tab.waitForLoadState()
    const frame = tab.frameLocator('iframe')
    expect(await frame.locator('#accents').textContent()).toBe(
      'Résumé, España, à bientôt — 日本語'
    )
    await frame.locator('#report-action').click()
    expect(await frame.locator('#report-action').textContent()).toBe(
      'Report ready'
    )
    expect(
      await frame.locator('body').getAttribute('data-parent-blocked')
    ).toBe('yes')
    expect(
      await frame.locator('body').getAttribute('data-storage-blocked')
    ).toBe('yes')
    expect(
      await tab.locator('body').getAttribute('data-compromised')
    ).toBeNull()
    expect(await tab.evaluate(() => window.opener)).toBeNull()
  } finally {
    await tab.close()
    await page.locator('#open-report').evaluate((link) => link.remove())
    await page.evaluate((href) => URL.revokeObjectURL(href), url)
  }
})
