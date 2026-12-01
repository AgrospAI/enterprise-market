// Scripts run in an opaque origin: never add allow-same-origin alongside this.
export const HTML_SANDBOX = 'allow-scripts'

// Generated reports often bundle inline code or load chart libraries from a CDN.
// Keep forms, embedded frames, and app-origin access disabled by default.
const HTML_POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' https: blob:",
  "style-src 'unsafe-inline' https:",
  'img-src https: data: blob:',
  'font-src https: data:',
  'connect-src https: data: blob:',
  'media-src https: data: blob:',
  'worker-src blob:',
  "base-uri 'none'",
  "form-action 'none'"
].join('; ')

export function buildHtmlDocument(html: string): string {
  // Place the policy before report markup so it also governs early scripts.
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${HTML_POLICY}">${html}`
}

export function buildHtmlTabDocument(html: string): string {
  // The new tab contains only a sandboxed frame, never raw report scripts in
  // the app's blob origin. Escaping prevents breaking out of srcdoc.
  const source = buildHtmlDocument(html)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
  return `<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>HTML preview</title><style>html,body{margin:0;height:100%}iframe{display:block;width:100%;height:100%;border:0}</style><iframe title="HTML preview" sandbox="${HTML_SANDBOX}" referrerpolicy="no-referrer" srcdoc="${source}"></iframe>`
}
