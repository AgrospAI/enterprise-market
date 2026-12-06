import { ProviderInstance } from '@oceanprotocol/lib'
import axios from 'axios'
import {
  getStoredVerifierSessionId,
  storeVerifierSession
} from '@utils/verifierSession'
import {
  isPolicyServerChecked,
  requiresCredentialPresentation,
  isPolicyServerConfiguredForEndpoint,
  ensureAccountGatedPolicyServerSession
} from './policyServer'

// The module pulls in app config, the ocean library and i18n at import time; none
// of that matters for these unit tests.
jest.mock(
  'app.config.cjs',
  () => ({
    __esModule: true,
    default: { ssiEnabled: true, opaServer: '' },
    customProviderUrl: 'http://node.test:8000'
  }),
  // resolved by the bundler (tsconfig baseUrl), not by Jest's resolver
  { virtual: true }
)
jest.mock('@oceanprotocol/lib', () => ({
  LoggerInstance: {
    log: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    info: jest.fn()
  },
  ProviderInstance: { initializePSVerification: jest.fn() }
}))
jest.mock('../../i18n/index', () => ({
  // the real lingui call interpolates {value0}; mirror just that much
  i18n: {
    _: (text: string, values?: Record<string, string>) =>
      text.replace('{value0}', values?.value0 ?? '')
  }
}))
jest.mock('@utils/verifierSession', () => ({
  getStoredVerifierSessionId: jest.fn(),
  storeVerifierSession: jest.fn()
}))
jest.mock('./ssiWallet', () => ({ extractURLSearchParams: () => ({}) }))
jest.mock('axios', () => ({
  __esModule: true,
  default: { post: jest.fn() }
}))

const axiosPost = axios.post as jest.MockedFunction<typeof axios.post>

const initializePSVerification =
  ProviderInstance.initializePSVerification as jest.MockedFunction<
    typeof ProviderInstance.initializePSVerification
  >
const storedSessionId = getStoredVerifierSessionId as jest.MockedFunction<
  typeof getStoredVerifierSessionId
>
const storeSession = storeVerifierSession as jest.MockedFunction<
  typeof storeVerifierSession
>

const ADDRESS_ALLOW = {
  allow: [{ type: 'address', values: [{ address: '*' }] }]
}
const SSI_ALLOW = {
  allow: [
    {
      type: 'SSIpolicy',
      values: [
        {
          request_credentials: [
            { type: 'gx:LegalPerson', format: 'jwt_vc_json' }
          ],
          vc_policies: ['signature'],
          vp_policies: []
        }
      ]
    }
  ]
}

const DID = 'did:ope:asset'
const SERVICE_ID = 'did:ope:asset:compute'
const ENDPOINT = 'http://node.test:8000'
const signer = {} as any

const assetWith = (credentials?: unknown) =>
  ({
    id: DID,
    credentialSubject: credentials ? { credentials } : {}
  } as any)

const serviceWith = (credentials?: unknown) =>
  ({ id: SERVICE_ID, credentials } as any)

describe('isPolicyServerChecked', () => {
  it('mirrors the node: any credentials block routes to the policy server', () => {
    expect(isPolicyServerChecked(assetWith(ADDRESS_ALLOW), serviceWith())).toBe(
      true
    )
    expect(isPolicyServerChecked(assetWith(), serviceWith(ADDRESS_ALLOW))).toBe(
      true
    )
    expect(isPolicyServerChecked(assetWith({}), serviceWith())).toBe(true)
  })

  it('is false for a fully public asset', () => {
    expect(isPolicyServerChecked(assetWith(), serviceWith())).toBe(false)
    expect(isPolicyServerChecked(undefined, undefined)).toBe(false)
  })
})

describe('requiresCredentialPresentation', () => {
  it('only fires for SSIpolicy entries with something to check', () => {
    expect(
      requiresCredentialPresentation(assetWith(ADDRESS_ALLOW), serviceWith())
    ).toBe(false)
    expect(
      requiresCredentialPresentation(assetWith(), serviceWith(SSI_ALLOW))
    ).toBe(true)
    expect(
      requiresCredentialPresentation(assetWith(SSI_ALLOW), serviceWith())
    ).toBe(true)
    expect(
      requiresCredentialPresentation(
        assetWith({
          allow: [{ type: 'SSIpolicy', values: [{ vc_policies: [] }] }]
        }),
        serviceWith()
      )
    ).toBe(false)
  })
})

describe('ensureAccountGatedPolicyServerSession', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    storedSessionId.mockReturnValue('')
    storeSession.mockReturnValue({})
    initializePSVerification.mockResolvedValue({
      success: true,
      message: { sessionId: 'session-123' }
    } as any)
  })

  it('gets a session for an address-only asset and caches it as a skip session', async () => {
    const sessionId = await ensureAccountGatedPolicyServerSession(
      assetWith(ADDRESS_ALLOW),
      serviceWith(ADDRESS_ALLOW),
      '0xConsumer',
      signer,
      ENDPOINT,
      true
    )

    expect(sessionId).toBe('session-123')
    expect(initializePSVerification).toHaveBeenCalledTimes(1)
    expect(storeSession).toHaveBeenCalledWith(
      `${DID}_${SERVICE_ID}_skip`,
      'session-123'
    )
  })

  it('never asks for one on behalf of the credential flow', async () => {
    const sessionId = await ensureAccountGatedPolicyServerSession(
      assetWith(ADDRESS_ALLOW),
      serviceWith(SSI_ALLOW),
      '0xConsumer',
      signer,
      ENDPOINT,
      true
    )

    expect(sessionId).toBe('')
    expect(initializePSVerification).not.toHaveBeenCalled()
  })

  it('opens a session even for a fully public asset — the node decides what it checks', async () => {
    // Regression guard: skipping on `!isPolicyServerChecked` denied whole jobs
    // because the marketplace's copy of the DDO can lag an on-chain gate edit.
    // A `skip` session for an asset the node never checks is inert; an empty
    // sessionId for one it does checks is fatal.
    const sessionId = await ensureAccountGatedPolicyServerSession(
      assetWith(),
      serviceWith(),
      '0xConsumer',
      signer,
      ENDPOINT,
      true
    )

    expect(sessionId).toBe('session-123')
    expect(initializePSVerification).toHaveBeenCalledTimes(1)
  })

  it('skips nodes that run without a policy server', async () => {
    await expect(
      ensureAccountGatedPolicyServerSession(
        assetWith(ADDRESS_ALLOW),
        serviceWith(),
        '0xConsumer',
        signer,
        ENDPOINT,
        false
      )
    ).resolves.toBe('')
    expect(initializePSVerification).not.toHaveBeenCalled()
  })

  it('reuses a cached session instead of asking again', async () => {
    storedSessionId.mockReturnValue('session-cached')

    await expect(
      ensureAccountGatedPolicyServerSession(
        assetWith(ADDRESS_ALLOW),
        serviceWith(),
        '0xConsumer',
        signer,
        ENDPOINT,
        true
      )
    ).resolves.toBe('session-cached')
    expect(initializePSVerification).not.toHaveBeenCalled()
  })

  it('falls back to the id in the success redirect', async () => {
    initializePSVerification.mockResolvedValueOnce({
      success: true,
      message: {
        redirectUri:
          'http://market.test:8080/?credential=success&id=session-from-redirect'
      }
    } as any)

    await expect(
      ensureAccountGatedPolicyServerSession(
        assetWith(ADDRESS_ALLOW),
        serviceWith(),
        '0xConsumer',
        signer,
        ENDPOINT,
        true
      )
    ).resolves.toBe('session-from-redirect')
  })

  it('fails loudly rather than sending an empty session', async () => {
    initializePSVerification.mockResolvedValueOnce({
      success: true,
      message: {
        redirectUri: 'http://market.test:8080/?credential=success&id='
      }
    } as any)

    await expect(
      ensureAccountGatedPolicyServerSession(
        assetWith(ADDRESS_ALLOW),
        serviceWith(),
        '0xConsumer',
        signer,
        ENDPOINT,
        true
      )
    ).rejects.toThrow(DID)
  })
})

describe('isPolicyServerConfiguredForEndpoint', () => {
  const NODE = 'http://node-probe.test:8000'

  it('re-probes after a negative answer, caches a positive one', async () => {
    axiosPost.mockResolvedValue({ data: { isPSConfigured: false } } as any)
    await expect(isPolicyServerConfiguredForEndpoint(NODE)).resolves.toBe(false)
    await expect(isPolicyServerConfiguredForEndpoint(NODE)).resolves.toBe(false)
    // a page must not freeze on "no policy server": each call re-asks
    expect(axiosPost).toHaveBeenCalledTimes(2)

    axiosPost.mockClear()
    axiosPost.mockResolvedValue({ data: { isPSConfigured: true } } as any)
    await expect(isPolicyServerConfiguredForEndpoint(NODE)).resolves.toBe(true)
    await expect(isPolicyServerConfiguredForEndpoint(NODE)).resolves.toBe(true)
    expect(axiosPost).toHaveBeenCalledTimes(1)
  })

  it('assumes a policy server when the probe fails', async () => {
    // e.g. the node is mid-restart: asking is cheap and fails loudly, staying
    // silent would send an empty session and get the job denied
    axiosPost.mockRejectedValueOnce(new Error('node restarting'))
    await expect(isPolicyServerConfiguredForEndpoint(NODE)).resolves.toBe(true)
  })

  it('needs an endpoint', async () => {
    await expect(isPolicyServerConfiguredForEndpoint('')).resolves.toBe(false)
    await expect(isPolicyServerConfiguredForEndpoint(undefined)).resolves.toBe(
      false
    )
  })
})
