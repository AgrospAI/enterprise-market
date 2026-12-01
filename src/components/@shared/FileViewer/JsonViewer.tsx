import { useLingui } from '@lingui/react'
import { i18n } from '../../../i18n/index'
import { useEffect, useRef, useState } from 'react'
import Button from '@shared/atoms/Button'
import ViewerIcon from './ViewerIcon'
import styles from './index.module.css'

function JsonNode({
  name,
  value,
  depth = 0
}: {
  name: string
  value: unknown
  depth?: number
}) {
  useLingui()

  const [expanded, setExpanded] = useState(depth === 0)
  const [count, setCount] = useState(100)
  if (value === null || typeof value !== 'object')
    return (
      <div className={styles.jsonLeaf}>
        <span className={styles.jsonKey}>{name}: </span>
        <span
          className={
            typeof value === 'string' ? styles.jsonString : styles.jsonLiteral
          }
        >
          {JSON.stringify(value)}
        </span>
      </div>
    )
  const entries = Object.entries(value)
  const summary = Array.isArray(value)
    ? i18n._('{name} ({count, plural, one {# item} other {# items}})', {
        name,
        count: entries.length
      })
    : i18n._('{name} ({count, plural, one {# key} other {# keys}})', {
        name,
        count: entries.length
      })
  return (
    <div className={styles.jsonNode}>
      <button
        className={styles.jsonToggle}
        type="button"
        aria-label={summary}
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        <span aria-hidden="true" className={styles.chevron}>
          {expanded ? '▾' : '▸'}
        </span>
        {summary}
      </button>
      {expanded && (
        <div className={styles.jsonChildren}>
          {depth >= 20 ? (
            <p>{i18n._('Maximum preview depth reached.')}</p>
          ) : (
            entries
              .slice(0, count)
              .map(([key, child]) => (
                <JsonNode
                  key={key}
                  name={key}
                  value={child}
                  depth={depth + 1}
                />
              ))
          )}
          {entries.length > count && depth < 20 && (
            <Button
              style="text"
              size="small"
              type="button"
              onClick={() => setCount(count + 100)}
            >
              {i18n._('Show more')}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

export default function JsonViewer({ value }: { value: unknown }) {
  useLingui()

  const [raw, setRaw] = useState(false)
  const [copyStatus, setCopyStatus] = useState('')
  const copyTimer = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => () => clearTimeout(copyTimer.current), [])
  return (
    <section className={styles.json} aria-label={i18n._('JSON viewer')}>
      <div className={styles.jsonBody}>
        <div className={styles.jsonToolbar}>
          <Button
            type="button"
            style="outlined"
            size="small"
            className={styles.iconButton}
            aria-label={raw ? i18n._('Tree view') : i18n._('Raw JSON')}
            title={raw ? i18n._('Tree view') : i18n._('Raw JSON')}
            onClick={() => setRaw(!raw)}
          >
            <ViewerIcon name={raw ? 'tree' : 'code'} />
          </Button>
          <Button
            type="button"
            style="text"
            size="small"
            className={styles.iconButton}
            aria-label={
              copyStatus === 'Copied' ? i18n._('Copied') : i18n._('Copy JSON')
            }
            title={
              copyStatus === 'Copied' ? i18n._('Copied') : i18n._('Copy JSON')
            }
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(
                  JSON.stringify(value, null, 2)
                )
                clearTimeout(copyTimer.current)
                setCopyStatus('Copied')
                copyTimer.current = setTimeout(() => setCopyStatus(''), 2000)
              } catch {
                setCopyStatus('Unable to copy')
              }
            }}
          >
            <ViewerIcon name={copyStatus === 'Copied' ? 'check' : 'copy'} />
          </Button>
          <span className={styles.srOnly} role="status">
            {copyStatus &&
              (copyStatus === 'Copied'
                ? i18n._('Copied')
                : i18n._('Unable to copy'))}
          </span>
        </div>
        {raw ? (
          <pre>{JSON.stringify(value, null, 2)}</pre>
        ) : (
          <JsonNode name="JSON" value={value} />
        )}
      </div>
    </section>
  )
}
