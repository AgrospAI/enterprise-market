import { useLingui } from '@lingui/react'
import { i18n } from '../../../i18n/index'
import Button from '@shared/atoms/Button'
import { useMemo, useState } from 'react'
import Papa from 'papaparse'
import { PREVIEW_LIMITS } from './fileTypes'
import styles from './index.module.css'

export default function CsvViewer({ text }: { text: string }) {
  useLingui()

  const [header, setHeader] = useState(true)
  const [page, setPage] = useState(0)
  const [sort, setSort] = useState<{ column: number; direction: number }>()
  const parsed = useMemo(
    () =>
      Papa.parse<string[]>(text, {
        skipEmptyLines: true,
        preview: PREVIEW_LIMITS.csvRows + 1
      }),
    [text]
  )
  const rows = useMemo(() => {
    const data = (header ? parsed.data.slice(1) : parsed.data).slice(
      0,
      PREVIEW_LIMITS.csvRows
    )
    return sort
      ? [...data].sort(
          (a, b) =>
            (a[sort.column] || '').localeCompare(
              b[sort.column] || '',
              undefined,
              { numeric: true }
            ) * sort.direction
        )
      : data
  }, [parsed, header, sort])
  const columns = Math.min(
    PREVIEW_LIMITS.columns,
    parsed.data.reduce((max, row) => Math.max(max, row.length), 0)
  )
  const pages = Math.max(1, Math.ceil(rows.length / PREVIEW_LIMITS.pageSize))
  return (
    <>
      <label>
        <input
          type="checkbox"
          checked={header}
          onChange={(event) => {
            setHeader(event.target.checked)
            setPage(0)
          }}
        />
        {i18n._('First row contains headers')}
      </label>
      <p>
        {i18n._(
          '{rows} preview rows, {columns} columns. Preview limited to {maxRows} rows and {maxColumns} columns.',
          {
            rows: rows.length,
            columns,
            maxRows: PREVIEW_LIMITS.csvRows,
            maxColumns: PREVIEW_LIMITS.columns
          }
        )}
      </p>
      {parsed.errors.length > 0 && (
        <p role="status">
          {i18n._('CSV parsing warning: ')}
          {parsed.errors[0].message}
        </p>
      )}
      <div className={styles.table}>
        <table>
          <thead>
            <tr>
              {Array.from({ length: columns }, (_, column) => (
                <th key={column}>
                  <button
                    type="button"
                    onClick={() => {
                      setSort({
                        column,
                        direction: sort?.column === column ? -sort.direction : 1
                      })
                      setPage(0)
                    }}
                  >
                    {header
                      ? parsed.data[0]?.[column]
                      : i18n._('Column {value0}', { value0: column + 1 })}
                    {sort?.column === column
                      ? sort.direction === 1
                        ? ' ↑'
                        : ' ↓'
                      : ''}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows
              .slice(
                page * PREVIEW_LIMITS.pageSize,
                (page + 1) * PREVIEW_LIMITS.pageSize
              )
              .map((row, index) => (
                <tr key={index}>
                  {Array.from({ length: columns }, (_, column) => (
                    <td key={column}>{row[column]}</td>
                  ))}
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      <nav aria-label={i18n._('CSV pages')}>
        <Button
          style="outlined"
          size="small"
          type="button"
          disabled={page === 0}
          onClick={() => setPage(page - 1)}
        >
          {i18n._('Previous')}
        </Button>{' '}
        {i18n._('Page {page} of {pages}', { page: page + 1, pages })}{' '}
        <Button
          style="outlined"
          size="small"
          type="button"
          disabled={page + 1 >= pages}
          onClick={() => setPage(page + 1)}
        >
          {i18n._('Next')}
        </Button>
      </nav>
    </>
  )
}
