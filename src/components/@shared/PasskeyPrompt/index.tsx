import { useLingui } from '@lingui/react'
import { i18n } from '../../../i18n/index'
import { ReactElement, useSyncExternalStore } from 'react'
import Modal from '@shared/atoms/Modal'
import Button from '@shared/atoms/Button'
import {
  getPasskeyRequest,
  subscribePasskeyRequest
} from '@utils/wallet/passkeyGate'
import styles from './index.module.css'

/**
 * Where the browser opens a passkey only from a click (Safari, and every
 * browser on iOS), a Dfns signature waits here for one.
 */
export default function PasskeyPrompt(): ReactElement | null {
  useLingui()

  const request = useSyncExternalStore(
    subscribePasskeyRequest,
    getPasskeyRequest,
    () => undefined
  )
  if (!request) return null

  return (
    <Modal
      title={i18n._('Confirm with your passkey')}
      isOpen
      onToggleModal={request.cancel}
      shouldCloseOnOverlayClick
    >
      <p className={styles.description}>
        {i18n._(
          'Your Dfns wallet signs with your passkey. Press Continue to open it.'
        )}
      </p>
      <div className={styles.actions}>
        <Button type="button" style="text" onClick={request.cancel}>
          {i18n._('Cancel')}
        </Button>
        <Button type="button" style="primary" onClick={request.confirm}>
          {i18n._('Continue')}
        </Button>
      </div>
    </Modal>
  )
}
