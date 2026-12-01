import { useLingui } from '@lingui/react'
import { i18n } from '../../../i18n/index'
import Loader from '@shared/atoms/Loader'
import styles from './index.module.css'

export default function PreviewLoader({ message }: { message?: string }) {
  useLingui()
  return (
    <div role="status" className={styles.loading}>
      <Loader noMargin message={message ?? i18n._('Loading preview…')} />
    </div>
  )
}
