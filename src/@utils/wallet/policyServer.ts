import { i18n } from '../../i18n/index'
/* eslint-disable camelcase */
import { LoggerInstance, ProviderInstance } from '@oceanprotocol/lib'
import appConfig, { customProviderUrl } from 'app.config.cjs'
import axios from 'axios'
import type { Signer } from 'ethers'
import { Asset } from 'src/@types/Asset'
import { Credential } from 'src/@types/ddo/Credentials'
import { requiresSsi } from '@utils/credentials'
import {
  getStoredVerifierSessionId,
  storeVerifierSession
} from '@utils/verifierSession'
import {
  PolicyServerCheckSessionIdAction,
  PolicyServerCheckSessionMessage,
  PolicyServerInitiateActionData,
  PolicyServerInitiateMessage,
  PolicyServerRedirectMessage,
  PolicyServerActions,
  PolicyServerGetPdAction,
  PolicyServerPresentationDefinition,
  PolicyServerCheckSessionResponse,
  PolicyServerCredentialPolicyResults,
  PolicyServerPolicyArgs,
  PolicyServerPrimitive,
  PolicyServerGetOpaServerUrlAction
} from 'src/@types/PolicyServer'

const POLICY_SERVER_REQUEST_TIMEOUT = 10_000

export async function getIsPolicyServerConfigured(
  serviceEndpoint: string,
  signal?: AbortSignal
): Promise<boolean> {
  const nodeUrl = serviceEndpoint.replace(/\/+$/, '')
  const response = await axios.post(
    `${nodeUrl}/directCommand`,
    { command: 'status' },
    { signal, timeout: POLICY_SERVER_REQUEST_TIMEOUT }
  )

  if (typeof response.data?.isPSConfigured !== 'boolean') {
    throw new Error('Ocean node status returned an invalid response.')
  }

  return response.data.isPSConfigured
}

export async function getOpaServerUrl(
  serviceEndpoint: string
): Promise<string | undefined> {
  if (!appConfig.ssiEnabled) return appConfig.opaServer

  try {
    const nodeUrl = serviceEndpoint?.replace(/\/+$/, '')
    if (!nodeUrl) {
      throw new Error(
        'Cannot resolve the OPA server URL without an Ocean Node URL.'
      )
    }

    const action: PolicyServerGetOpaServerUrlAction = {
      action: PolicyServerActions.GET_OPA_SERVER_URL
    }
    const response = await axios.post(
      `${nodeUrl}/api/services/PolicyServerPassthrough`,
      { policyServerPassthrough: action },
      { timeout: POLICY_SERVER_REQUEST_TIMEOUT }
    )
    const hasMessage =
      typeof response.data === 'object' &&
      response.data !== null &&
      'message' in response.data
    const result = hasMessage ? response.data.message : response.data

    if (result === null || result === undefined || result === '') {
      return appConfig.opaServer
    }
    if (typeof result !== 'string') {
      throw new Error('Ocean Node returned an invalid OPA server URL response.')
    }

    return result
  } catch (error) {
    LoggerInstance.warn(
      '[Policy Server] Failed to resolve OPA server URL; using the configured fallback.',
      error
    )
    return appConfig.opaServer
  }
}

export async function requestCredentialPresentation(
  asset: Asset,
  consumerAddress: string,
  serviceId: string,
  signer: Signer
): Promise<{
  success: boolean
  openid4vc: PolicyServerInitiateMessage
  policyServerData: PolicyServerInitiateActionData
}> {
  try {
    const policyServer: PolicyServerInitiateActionData = {
      sessionId: '',
      successRedirectUri: ``,
      errorRedirectUri: ``,
      responseRedirectUri: ``,
      presentationDefinitionUri: ``
    }
    const command = {
      documentId: asset.id,
      serviceId,
      consumerAddress,
      policyServer
    }
    const initializePs = await ProviderInstance.initializePSVerification(
      customProviderUrl,
      signer,
      command
    )

    // The provider may return `message` as either a string (the openid4vp URL)
    // or an object with `redirectUri`. Normalize to the expected object shape.
    const rawMessage = initializePs?.message
    const openid4vcMessage: PolicyServerRedirectMessage =
      typeof rawMessage === 'string' ? { redirectUri: rawMessage } : rawMessage

    const providerSessionId =
      typeof openid4vcMessage === 'object' &&
      openid4vcMessage !== null &&
      'sessionId' in openid4vcMessage &&
      typeof openid4vcMessage.sessionId === 'string'
        ? openid4vcMessage.sessionId
        : ''

    return {
      success: initializePs?.success,
      openid4vc: openid4vcMessage,
      policyServerData: {
        ...policyServer,
        sessionId: providerSessionId
      }
    }
  } catch (error) {
    if (error.request?.response) {
      const err = JSON.parse(error.request.response)
      throw err
    }
    if (error.response?.data) {
      throw error.response?.data
    }
    throw error
  }
}

export function isPolicyServerRedirectMessage(
  value: PolicyServerInitiateMessage
): value is PolicyServerRedirectMessage {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof value.redirectUri === 'string'
  )
}

export async function checkVerifierSessionId(
  sessionId: string
): Promise<PolicyServerCheckSessionResponse> {
  try {
    const action: PolicyServerCheckSessionIdAction = {
      action: PolicyServerActions.CHECK_SESSION_ID,
      sessionId
    }
    const response = await axios.post(
      `${customProviderUrl}/api/services/PolicyServerPassthrough`,
      {
        policyServerPassthrough: action
      }
    )

    if (typeof response.data === 'string' && response.data.length === 0) {
      // eslint-disable-next-line no-throw-literal
      throw { success: false, message: i18n._('Invalid session id') }
    }

    return response.data
  } catch (error) {
    if (error.response?.data) {
      throw error.response?.data
    }
    throw error
  }
}

function isPolicyServerPolicyArgs(
  args: unknown
): args is PolicyServerPolicyArgs {
  return typeof args === 'object' && args !== null
}

function isPolicyServerCheckSessionResponse(
  value: unknown
): value is PolicyServerCheckSessionResponse {
  return typeof value === 'object' && value !== null
}

function isPolicyServerCheckSessionMessage(
  value: unknown
): value is PolicyServerCheckSessionMessage {
  return typeof value === 'object' && value !== null
}

function isPrimitiveRecord(
  value: unknown
): value is Record<string, PolicyServerPrimitive> {
  if (typeof value !== 'object' || value === null) return false
  return Object.values(value).every((entry) => {
    return (
      typeof entry === 'string' ||
      typeof entry === 'number' ||
      typeof entry === 'boolean' ||
      entry === null
    )
  })
}

function getPolicyResultsEntries(
  checkSessionResponse: unknown
): PolicyServerCredentialPolicyResults[] {
  if (!isPolicyServerCheckSessionResponse(checkSessionResponse)) return []
  const nestedResults = isPolicyServerCheckSessionMessage(
    checkSessionResponse.message
  )
    ? checkSessionResponse.message.policyResults?.results
    : undefined
  const results = checkSessionResponse.policyResults?.results ?? nestedResults
  if (!Array.isArray(results)) return []
  return results
}

export interface FailedPolicyDetail {
  credential: string
  policy: string
  policyName?: string
  description?: string
  reason?: string
  expectation?: string
}

function extractHumanReadableReason(errorText: unknown): string | undefined {
  if (typeof errorText !== 'string') return undefined
  const firstLine = errorText.split('\n')[0]?.trim()
  if (!firstLine) return undefined
  const withoutExceptionPrefix = firstLine
    .replace(/^.*Exception:\s*/, '')
    .trim()
  return withoutExceptionPrefix || firstLine
}

export function extractFailedPolicyDetails(
  checkSessionResponse: unknown
): FailedPolicyDetail[] {
  const results = getPolicyResultsEntries(checkSessionResponse)
  if (!Array.isArray(results)) return []

  return results.reduce<FailedPolicyDetail[]>((accumulator, entry) => {
    const credential =
      typeof entry?.credential === 'string' && entry.credential.length > 0
        ? entry.credential
        : i18n._('Unknown credential')

    if (!Array.isArray(entry?.policyResults)) return accumulator

    const failedDetails = entry.policyResults
      .filter((policyResult) => policyResult?.is_success === false)
      .map((policyResult) => {
        const policy =
          typeof policyResult?.policy === 'string' &&
          policyResult.policy.length > 0
            ? policyResult.policy
            : i18n._('Unknown policy')
        const policyArgs = isPolicyServerPolicyArgs(policyResult?.args)
          ? policyResult.args
          : undefined
        const policyName =
          typeof policyArgs?.policy_name === 'string'
            ? policyArgs.policy_name
            : undefined
        const description =
          typeof policyResult?.description === 'string'
            ? policyResult.description
            : undefined
        const reason = extractHumanReadableReason(policyResult?.error)
        const argument = policyArgs?.argument
        let expectation: string | undefined
        if (isPrimitiveRecord(argument)) {
          const [key] = Object.keys(argument)
          const value = key ? argument[key] : undefined
          if (
            typeof key === 'string' &&
            (typeof value === 'string' ||
              typeof value === 'number' ||
              typeof value === 'boolean' ||
              value === null)
          ) {
            expectation = `${key}=${String(value)}`
          }
        }

        return {
          credential,
          policy,
          policyName,
          description,
          reason,
          expectation
        }
      })

    return [...accumulator, ...failedDetails]
  }, [])
}

export async function getPd(
  sessionId: string
): Promise<PolicyServerPresentationDefinition> {
  try {
    const action: PolicyServerGetPdAction = {
      action: PolicyServerActions.GET_PD,
      sessionId
    }
    const response = await axios.post(
      `${customProviderUrl}/api/services/PolicyServerPassthrough`,
      {
        policyServerPassthrough: action
      }
    )

    if (typeof response.data === 'string' && response.data.length === 0) {
      // eslint-disable-next-line no-throw-literal
      throw {
        success: false,
        message: i18n._('Could not read presentation definition')
      }
    }

    return response.data?.message
  } catch (error) {
    if (error.response?.data) {
      throw error.response?.data
    }
    throw error
  }
}

/** Anything that looks like an asset/service pair we may need a session for. */
interface PolicyServerCheckableAsset {
  id?: string
  credentialSubject?: { credentials?: Credential }
}

interface PolicyServerCheckableService {
  id?: string
  credentials?: Credential
}

/**
 * Whether ocean-node will consult the policy server for this asset.
 *
 * The node does not distinguish "credential gated" from "address gated":
 * `feesHandler` asks the policy server about every asset with a truthy
 * credentials block (`if (credentials)`), and only falls back to its own
 * `checkCredentials()` when the node has no policy server configured. So an
 * asset published with the default `address: *` allow list still needs a
 * session id in the `policyServer` array of `computeStart` — an empty one is
 * rejected with "Request body does not contain available sessionId".
 */
export function isPolicyServerChecked(
  asset?: PolicyServerCheckableAsset,
  service?: PolicyServerCheckableService
): boolean {
  return Boolean(asset?.credentialSubject?.credentials || service?.credentials)
}

/**
 * Whether the asset needs the OpenID4VP exchange, i.e. it carries an SSIpolicy
 * with something to check. Those sessions belong to the CheckCredentials flow
 * (the "check credentials" button) — we must not hand out a session for them
 * without the presentation, which is exactly what the credential gate is for.
 */
export function requiresCredentialPresentation(
  asset?: PolicyServerCheckableAsset,
  service?: PolicyServerCheckableService
): boolean {
  return (
    requiresSsi(asset?.credentialSubject?.credentials) ||
    requiresSsi(service?.credentials)
  )
}

const policyServerConfiguredCache = new Map<string, boolean>()

/**
 * Cached `isPSConfigured` lookup, so a submission asks the node only once.
 *
 * Only positive answers are cached. A page that probed while the node was
 * restarting — or before its policy server was wired up — must not keep
 * answering "no policy server" for the rest of its life: that quietly sends an
 * empty sessionId and the job is denied with "Access to asset … was denied".
 * A failed probe is treated as "assume one" for the same reason: asking costs
 * one request and fails loudly, guessing wrong fails silently.
 */
export async function isPolicyServerConfiguredForEndpoint(
  serviceEndpoint?: string
): Promise<boolean> {
  const nodeUrl = serviceEndpoint?.replace(/\/+$/, '')
  if (!nodeUrl) return false
  if (policyServerConfiguredCache.get(nodeUrl) === true) return true

  try {
    const configured = await getIsPolicyServerConfigured(nodeUrl)
    if (configured) policyServerConfiguredCache.set(nodeUrl, true)
    else policyServerConfiguredCache.delete(nodeUrl)
    return configured
  } catch (error) {
    LoggerInstance.warn(
      '[Policy Server] Could not determine whether the node has one configured; assuming it has.',
      error
    )
    return true
  }
}

function sessionIdFromRedirectUri(redirectUri?: string): string {
  if (!redirectUri) return ''
  try {
    return new URL(redirectUri).searchParams.get('id') || ''
  } catch {
    return ''
  }
}

/**
 * Obtain a policy-server session for an asset that is gated by account
 * verification only (an address allow list, no SSIpolicy).
 *
 * The policy server answers these requests immediately — there is no
 * presentation to satisfy — so the exchange needs no wallet interaction and can
 * run silently as part of the order. This is what keeps an account-only
 * algorithm usable next to a credential-gated dataset: without it the
 * submission sends `sessionId: ''` for that asset and the node reports
 * "Access to asset did:ope:… was denied".
 *
 * Returns an empty string when no session is needed (no credentials block, or
 * the node runs without a policy server) or when the credential flow owns the
 * session (`requiresCredentialPresentation`).
 */
export async function ensureAccountGatedPolicyServerSession(
  asset?: PolicyServerCheckableAsset,
  service?: PolicyServerCheckableService,
  consumerAddress?: string,
  signer?: Signer,
  serviceEndpoint?: string,
  /** Pass the caller's own answer to skip the `isPSConfigured` round-trip. */
  policyServerConfigured?: boolean
): Promise<string> {
  if (!asset?.id || !service?.id) return ''

  const stored = getStoredVerifierSessionId(asset.id, service.id)
  if (stored) return stored

  const checked = isPolicyServerChecked(asset, service)
  const needsPresentation = requiresCredentialPresentation(asset, service)
  const configured =
    policyServerConfigured ??
    (await isPolicyServerConfiguredForEndpoint(serviceEndpoint))

  // Not a debug aid for its own sake: when this returns '' the submission goes
  // out with an empty sessionId and the node answers "Access to asset … was
  // denied" with no hint of why. Without this line the only way to find out
  // which guard fired is to guess.
  LoggerInstance.log('[Policy Server] account-gated session decision', {
    did: asset.id,
    serviceId: service.id,
    checked,
    needsPresentation,
    hasSigner: Boolean(signer),
    hasConsumerAddress: Boolean(consumerAddress),
    serviceEndpoint,
    policyServerConfigured,
    configured
  })

  // No `if (!checked) return ''` here on purpose. The node — not the
  // marketplace — decides which assets it forwards to the policy server
  // (`if (credentials)` in feesHandler), and the marketplace's working copy of
  // the DDO is not guaranteed to still carry the credentials block (gates are
  // edited on chain, and the wizard may hold a pre-edit asset). Skipping on
  // `!checked` was exactly how an account-gated algorithm ended up submitted
  // with `sessionId: ""` and the whole job denied. Opening a `skip` session for
  // an asset the node never checks costs one request and is harmless; not
  // opening one for an asset it does checks fails the job.
  if (needsPresentation) return ''
  if (!signer || !consumerAddress) return ''
  if (!configured) return ''

  const presentation = await requestCredentialPresentation(
    asset as Asset,
    consumerAddress,
    service.id,
    signer
  )
  const sessionId =
    presentation?.policyServerData?.sessionId ||
    sessionIdFromRedirectUri(presentation?.openid4vc?.redirectUri)

  if (!sessionId) {
    throw new Error(
      i18n._('The policy server did not return a session for {value0}.', {
        value0: asset.id
      })
    )
  }

  // Same key the CheckCredentials "skip" flow uses, so the rest of the market
  // (Review step, downloads, retries) sees the session too.
  storeVerifierSession(`${asset.id}_${service.id}_skip`, sessionId)
  return sessionId
}
