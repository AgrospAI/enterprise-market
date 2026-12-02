import { useEffect, useRef, useState } from 'react'
import { useLingui } from '@lingui/react'
import { i18n } from '../../i18n/index'
import Button from '@shared/atoms/Button'
import Modal from '@shared/atoms/Modal'
import { useRequestNotifications } from '@hooks/useRequestNotifications'
import { useRegistryMutation } from '@hooks/useAccessRequests'
import { RegistryConfig } from '@utils/accessRequests/config'
import styles from './index.module.css'

export default function DismissAll({
  config,
  direction,
  requestIds
}: {
  config: RegistryConfig
  direction: 'received' | 'sent'
  requestIds: string[]
}) {
  useLingui()
  const { data } = useRequestNotifications(direction)
  const mutation = useRegistryMutation(config)
  const [open, setOpen] = useState(false)
  const unread = Object.entries(data || {}).filter(([id]) =>
    requestIds.includes(id)
  )
  const [pending, setPending] = useState(false)
  const [error, setError] = useState(false)
  const running = useRef(false)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  async function dismissAll() {
    if (running.current) return
    running.current = true
    setPending(true)
    setError(false)
    try {
      for (const [id, revision] of unread) {
        if (!alive.current) break
        await mutation.mutateAsync({
          action: 'markSeen',
          args: [BigInt(id), revision]
        })
      }
      if (alive.current) setOpen(false)
    } catch {
      if (alive.current) setError(true)
    } finally {
      running.current = false
      if (alive.current) setPending(false)
    }
  }

  return (
    <>
      {(pending || unread.length > 0) && (
        <button
          type="button"
          className={styles.dismissIcon}
          disabled={pending}
          aria-label={i18n._('Dismiss all')}
          title={i18n._('Dismiss all')}
          onClick={() => {
            setError(false)
            setOpen(true)
          }}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M14 8a5 5 0 0 0-10 0c0 7-2 7-2 9h14c0-2-2-2-2-9M7 21h4m6-17 5 5m0-5-5 5"
            />
          </svg>
        </button>
      )}
      {open && (
        <Modal
          isOpen
          title={i18n._('Dismiss all notifications?')}
          compact
          onToggleModal={() => {
            if (!pending) setOpen(false)
          }}
          shouldCloseOnOverlayClick={!pending}
          shouldCloseOnEsc={!pending}
        >
          {error && (
            <p role="alert">
              {i18n._('Could not dismiss all notifications. Please try again.')}
            </p>
          )}
          <div className={styles.controls}>
            <Button
              style="primary"
              disabled={pending || !unread.length}
              onClick={dismissAll}
            >
              {pending ? i18n._('Dismissing…') : i18n._('Dismiss all')}
            </Button>
            <Button
              style="text"
              disabled={pending}
              onClick={() => setOpen(false)}
            >
              {i18n._('Cancel')}
            </Button>
          </div>
        </Modal>
      )}
    </>
  )
}
