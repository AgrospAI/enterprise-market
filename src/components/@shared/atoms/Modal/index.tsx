import { i18n } from '../../../../i18n/index'
import { useLingui } from '@lingui/react'
import { ReactElement, ReactNode } from 'react'
import ReactModal from 'react-modal'
import styles from './index.module.css'

if (process.env.NODE_ENV !== 'test') ReactModal.setAppElement('#__next')

type ModalClassName = ReactModal.Props['className']

function mergeClassName(base: string, extra?: ModalClassName): ModalClassName {
  if (!extra) return base
  if (typeof extra === 'string') return `${base} ${extra}`.trim()
  return {
    ...extra,
    base: `${base} ${extra.base || ''}`.trim()
  }
}

interface ModalProps extends ReactModal.Props {
  title: string
  headerContent?: ReactNode
  closeIcon?: ReactNode
  compact?: boolean
  onToggleModal: () => void
  children: ReactNode
}

export default function Modal({
  title,
  headerContent,
  closeIcon,
  compact = false,
  onToggleModal,
  children,
  className,
  overlayClassName,
  ...props
}: ModalProps): ReactElement {
  useLingui()

  return (
    <ReactModal
      onRequestClose={onToggleModal}
      bodyOpenClassName="ReactModal__Body--open"
      htmlOpenClassName="ReactModal__Html--open"
      contentLabel={title}
      className={mergeClassName(styles.modal, className)}
      overlayClassName={mergeClassName(styles.modalOverlay, overlayClassName)}
      {...props}
    >
      <header
        className={`${styles.header} ${compact ? styles.compactHeader : ''}`}
      >
        {headerContent ? (
          <div className={styles.headerContent}>{headerContent}</div>
        ) : (
          <h2 className={styles.title}>{title}</h2>
        )}
        <button
          className={styles.close}
          onClick={onToggleModal}
          data-testid="closeModal"
          type="button"
          aria-label={i18n._('Close dialog')}
        >
          {closeIcon || '\u00d7'}
        </button>
      </header>

      <div className={`${styles.body} ${compact ? styles.compactBody : ''}`}>
        {children}
      </div>
    </ReactModal>
  )
}
