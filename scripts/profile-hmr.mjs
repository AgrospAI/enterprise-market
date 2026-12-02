import { chromium } from 'playwright'
import { readFile, writeFile } from 'node:fs/promises'
import { performance } from 'node:perf_hooks'

// Run against an already-running dev server. Measure delivery to the browser,
// including the watcher, compilation, HMR transport, and CSS application.
const url = process.argv[2] || 'http://localhost:8008'
const file = 'src/stylesGlobal/styles.css'
const original = await readFile(file, 'utf8')
let lastWritten = original
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage()
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
let navigations = 0
page.on('framenavigated', (frame) => {
  if (frame === page.mainFrame()) navigations++
})

try {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 180000 })
  await page.locator('header').waitFor({ timeout: 60000 })
  await page.waitForTimeout(5000)
  const initialNavigations = navigations
  const samples = []
  for (let i = 0; i < 5; i++) {
    if ((await readFile(file, 'utf8')) !== lastWritten) {
      throw new Error(
        'Stylesheet changed during profiling; stopping to preserve edits.'
      )
    }
    const value = `probe-${Date.now()}`
    lastWritten = `${original}\n:root { --hmr-probe: ${value}; }\n`
    const start = performance.now()
    await writeFile(file, lastWritten)
    await page.waitForFunction(
      (expected) =>
        document.documentElement &&
        getComputedStyle(document.documentElement)
          .getPropertyValue('--hmr-probe')
          .trim() === expected,
      value,
      { timeout: 120000, polling: 20 }
    )
    samples.push(Math.round(performance.now() - start))
    await page.waitForTimeout(1000)
  }
  const sorted = [...samples].sort((a, b) => a - b)
  console.log(
    JSON.stringify(
      {
        url,
        samplesMs: samples,
        medianMs: sorted[2],
        fullReloads: navigations - initialNavigations,
        pageErrors: errors
      },
      null,
      2
    )
  )
  if (errors.length || navigations !== initialNavigations) process.exitCode = 1
} finally {
  // Never overwrite an edit someone made while the probe was running.
  const current = await readFile(file, 'utf8')
  if (current === lastWritten) {
    await writeFile(file, original)
  } else {
    await writeFile(
      file,
      current.replace(/\n:root \{ --hmr-probe: probe-\d+; \}\n/g, '')
    )
  }
  await browser.close()
}
