const { copyFileSync, mkdirSync } = require('node:fs')
const { dirname, join } = require('node:path')
const root = dirname(require.resolve('libarchive.js'))
const destination = join(__dirname, '../public/file-viewer')
mkdirSync(destination, { recursive: true })
for (const name of ['worker-bundle.js', 'libarchive.wasm']) {
  copyFileSync(join(root, name), join(destination, name))
}
