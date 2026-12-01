import { Trans, useLingui } from '@lingui/react'
import { i18n } from '../../i18n/index'
import { ReactElement, useEffect, useState } from 'react'
import { useChatPanel } from '@context/ChatPanel'
import { CloseIcon, SparkleIcon } from './icons'
import { shortcutLabel } from './shortcut'
import styles from './AssistantButton.module.css'

/** Set once the user has seen what the assistant can do, or opened it. */
export const INTRO_SEEN_KEY = 'assistant:intro-seen'

function readIntroSeen(): boolean {
  try {
    return window.localStorage.getItem(INTRO_SEEN_KEY) === '1'
  } catch {
    // Blocked storage: better not to show it on every page.
    return true
  }
}

function markIntroSeen(): void {
  try {
    window.localStorage.setItem(INTRO_SEEN_KEY, '1')
  } catch {}
}

/**
 * The header's way into the market assistant, shown while it can be used. Not
 * on the home page, where the assistant is the page itself.
 */
export default function AssistantButton(): ReactElement | null {
  useLingui()

  const { isAvailable, isOpen, inlineHost, toggle } = useChatPanel()
  // Read after mounting, so the server and the first render agree.
  const [showIntro, setShowIntro] = useState(false)

  useEffect(() => {
    if (isAvailable && !isOpen && !inlineHost) setShowIntro(!readIntroSeen())
  }, [isAvailable, isOpen, inlineHost])

  useEffect(() => {
    if (!isOpen) return
    setShowIntro(false)
    markIntroSeen()
  }, [isOpen])

  if (!isAvailable || inlineHost) return null

  function dismissIntro() {
    setShowIntro(false)
    markIntroSeen()
  }

  return (
    <span className={styles.wrapper}>
      <button
        type="button"
        className={styles.button}
        aria-expanded={isOpen}
        aria-controls="market-assistant"
        aria-label={i18n._('AI Assistant')}
        aria-describedby={showIntro ? 'assistant-intro' : undefined}
        title={i18n._('Open the AgrospAI Assistant ({value0})', {
          value0: shortcutLabel()
        })}
        onClick={toggle}
      >
        <SparkleIcon className={styles.icon} />
        <span className={styles.text}>{i18n._('AI Assistant')}</span>
      </button>
      {showIntro && (
        <span id="assistant-intro" className={styles.intro} role="note">
          <span>
            <Trans
              id="<0>New:</0> find, buy and download data, or run Compute-to-Data jobs, by chat."
              components={{ 0: <strong /> }}
            />
          </span>
          <button
            type="button"
            className={styles.introClose}
            aria-label={i18n._('Dismiss')}
            onClick={dismissIntro}
          >
            <CloseIcon />
          </button>
        </span>
      )}
    </span>
  )
}
