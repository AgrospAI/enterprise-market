import { useLingui } from '@lingui/react'
import { i18n } from '../../../i18n/index'
import { useState } from 'react'
import { locationName, ViewerLocation } from './navigation'
import styles from './index.module.css'

export default function Breadcrumb({
  location,
  onNavigate
}: {
  location: ViewerLocation
  onNavigate: (location: ViewerLocation) => void
}) {
  useLingui()

  const [expanded, setExpanded] = useState(false)
  const root = location.parents[0]
  const intermediate = location.parents.slice(1)
  return (
    <nav className={styles.breadcrumb} aria-label={i18n._('File path')}>
      {root && (
        <>
          <button
            type="button"
            className={styles.crumb}
            onClick={() => onNavigate(root)}
          >
            {locationName(root)}
          </button>
          <span aria-hidden="true">›</span>
        </>
      )}
      {intermediate.length > 0 && (
        <>
          <div className={styles.pathMenu}>
            <button
              type="button"
              className={styles.crumb}
              aria-label={i18n._('Show intermediate folders')}
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              …
            </button>
            {expanded && (
              <>
                <button
                  type="button"
                  className={styles.menuBackdrop}
                  aria-label={i18n._('Close path menu')}
                  onClick={() => setExpanded(false)}
                />
                <ul
                  className={styles.pathDropdown}
                  aria-label={i18n._('Intermediate folders')}
                >
                  {intermediate.map((parent, index) => (
                    <li key={index}>
                      <button
                        type="button"
                        className={styles.crumb}
                        onClick={() => {
                          setExpanded(false)
                          onNavigate(parent)
                        }}
                      >
                        {locationName(parent)}
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
          <span aria-hidden="true">›</span>
        </>
      )}
      <span
        className={styles.currentCrumb}
        aria-current="page"
        title={locationName(location)}
      >
        {locationName(location)}
      </span>
    </nav>
  )
}
