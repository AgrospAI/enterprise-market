import { i18n } from '../../i18n/index'
export interface Suggestion {
  label: string
  prompt: string
}

const downloadPrompt = () =>
  i18n._('Find a free dataset I can download, and prepare the download for me.')
const computePrompt = () =>
  i18n._(
    'Help me run a Compute-to-Data job: suggest a dataset and a compatible algorithm, then prepare the job.'
  )

/**
 * What to start with, for the page the user is on. They mix searching with
 * doing, because the examples are how users learn what the assistant can do.
 */
export function suggestionsFor(pathname: string, did?: string): Suggestion[] {
  const ask = (label: string, prompt = label): Suggestion => ({ label, prompt })
  if (pathname === '/asset/[did]' && did) {
    return [
      ask(
        i18n._('What is this asset and what does it cost?'),
        i18n._('What is the asset {value0} and what does it cost?', {
          value0: did
        })
      ),
      ask(
        i18n._('Get this asset for me'),
        i18n._(
          'Prepare what I need to use the asset {value0}: a download if it can be downloaded, otherwise a Compute-to-Data job with a compatible algorithm or dataset.',
          { value0: did }
        )
      ),
      ask(
        i18n._('What can I run with this asset?'),
        i18n._(
          'What can I run with the asset {value0}? Show what it is compatible with.',
          { value0: did }
        )
      )
    ]
  }
  if (pathname === '/search') {
    return [
      ask(i18n._('Find algorithms for satellite images')),
      ask(i18n._('Download a free dataset'), downloadPrompt()),
      ask(
        i18n._('Run an algorithm without downloading the data'),
        computePrompt()
      )
    ]
  }
  return [
    ask(i18n._('Find datasets about soil or crops')),
    ask(i18n._('Download a free dataset'), downloadPrompt()),
    ask(i18n._('Run an algorithm on a dataset'), computePrompt())
  ]
}

/** For a visitor without a session, whom the assistant can only help search. */
export function searchSuggestions(): Suggestion[] {
  return [
    {
      label: i18n._('Find datasets about soil or crops'),
      prompt: i18n._('Find datasets about soil or crops')
    },
    {
      label: i18n._('Free datasets I can download'),
      prompt: i18n._('Which datasets can I download for free?')
    },
    {
      label: i18n._('Algorithms for satellite images'),
      prompt: i18n._('Find algorithms for satellite images')
    }
  ]
}

/**
 * The home page's examples. They are drawn before the session is read, so
 * their labels are the same with and without one: only what is asked
 * differs. Without a session the assistant searches, and asks to sign in for
 * the job.
 */
export function homeSuggestions(isSearchOnly: boolean): Suggestion[] {
  return [
    {
      label: i18n._('Find datasets about soil or crops'),
      prompt: i18n._('Find datasets about soil or crops')
    },
    {
      label: i18n._('Free datasets I can download'),
      prompt: isSearchOnly
        ? i18n._('Which datasets can I download for free?')
        : downloadPrompt()
    },
    {
      label: i18n._('Run an algorithm on a dataset'),
      prompt: computePrompt()
    }
  ]
}
