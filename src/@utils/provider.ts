import { i18n } from '../i18n/index'
import {
  ArweaveFileObject,
  ComputeAlgorithm,
  ComputeEnvironment,
  ComputeOutput,
  FileInfo,
  IpfsFileObject,
  LoggerInstance,
  ProviderInstance,
  UrlFileObject,
  UserCustomParameters,
  getErrorMessage,
  S3FileObject,
  FtpFileObject
} from '@oceanprotocol/lib'
import type { dockerRegistryAuth as DockerRegistryAuth } from '@oceanprotocol/lib'
// if customProviderUrl is set, we need to call provider using this custom endpoint
import { customProviderUrl } from '../../app.config.cjs'
import type { KeyValuePair } from 'src/@types/KeyValuePair'
import { Signer } from 'ethers'
import { toast } from 'react-toastify'
import { Service } from 'src/@types/ddo/Service'
import { AssetExtended } from 'src/@types/AssetExtended'
import { ResourceType } from 'src/@types/ResourceType'
import {
  PolicyServerInitiateActionData,
  PolicyServerInitiateComputeActionData
} from 'src/@types/PolicyServer'
import { resolveVerifierSessionId } from './verifierSession'
import { ensureAccountGatedPolicyServerSession } from './wallet/policyServer'

const ENCRYPTED_PROVIDER_RESPONSE = /^0x[0-9a-fA-F]*$/

export type KnownStorageType =
  | 's3'
  | 'ipfs'
  | 'arweave'
  | 'url'
  | 'ftp'
  | 'smartcontract'
  | 'hidden'
  | 'ftp'

export type StorageType = KnownStorageType | (string & unknown)

function normalizeProviderEncryptResponse(response: string): string {
  if (ENCRYPTED_PROVIDER_RESPONSE.test(response)) return response

  throw new Error(getErrorMessage(response))
}

export async function encryptProviderData(
  data: unknown,
  chainId: number,
  providerUrl: string,
  signer: Signer
): Promise<string> {
  const response = await ProviderInstance.encrypt(
    data,
    chainId,
    providerUrl,
    signer
  )
  return normalizeProviderEncryptResponse(response)
}

export async function initializeProviderForComputeMulti(
  datasets:
    | {
        asset: AssetExtended
        service: Service
        accessDetails: AccessDetails
        sessionId: string
      }[]
    | undefined,
  algorithm: AssetExtended,
  algoSessionId: string,
  accountId: Signer,
  computeEnv: ComputeEnvironment,
  selectedResources: ResourceType,
  svcIndexAlgo: number,
  paymentTokenAddress: string,
  computeOutput?: ComputeOutput,
  queueMaxWaitTime?: number,
  algoParams?: Record<string, any>,
  datasetParams?: Record<string, any>,
  dockerRegistryAuth?: DockerRegistryAuth
) {
  const safeDatasets = datasets ?? []
  const computeAssets = safeDatasets.map(
    ({ asset, service, accessDetails }) => ({
      documentId: asset.id,
      serviceId: service.id,
      transferTxId: accessDetails.validOrderTx,
      userdata: datasetParams
    })
  )

  const computeAlgo: ComputeAlgorithm = {
    documentId: algorithm.id,
    serviceId: algorithm.credentialSubject.services[svcIndexAlgo].id,
    transferTxId: algorithm.accessDetails[svcIndexAlgo].validOrderTx,
    userdata: algoParams
  }

  const providerUrl =
    safeDatasets[0]?.service.serviceEndpoint ||
    algorithm.credentialSubject.services[svcIndexAlgo].serviceEndpoint ||
    customProviderUrl

  const consumerAddress = await accountId.getAddress()

  // The node forwards *every* asset that carries a credentials block to the
  // policy server — address-only allow lists included — and initializeCompute
  // is answered with 403 "Access to asset … was denied" when such an entry
  // has no session. Account-only assets never render the CheckCredentials
  // button, so nothing else in the flow would ever open one for them. Ask for
  // their skip sessions here, mirroring useComputeSubmission's computeStart
  // path: the helper caches under the same `<did>_<serviceId>_skip` key, so
  // the wizard opens at most one session per asset and every later step
  // (initializeCompute, computeStart, downloads) reuses it.
  const datasetSessions = await Promise.all(
    safeDatasets.map(async ({ asset, service, sessionId }) => ({
      documentId: asset.id,
      serviceId: service.id,
      sessionId:
        resolveVerifierSessionId(asset.id, service.id, sessionId) ||
        (await ensureAccountGatedPolicyServerSession(
          asset,
          service,
          consumerAddress,
          accountId,
          service.serviceEndpoint || providerUrl
        )),
      successRedirectUri: '',
      errorRedirectUri: '',
      responseRedirectUri: '',
      presentationDefinitionUri: ''
    }))
  )

  const algoService = algorithm.credentialSubject.services[svcIndexAlgo]
  const algorithmSession: PolicyServerInitiateComputeActionData = {
    documentId: algorithm.id,
    serviceId: algoService.id,
    sessionId:
      resolveVerifierSessionId(algorithm.id, algoService.id, algoSessionId) ||
      (await ensureAccountGatedPolicyServerSession(
        algorithm,
        algoService,
        consumerAddress,
        accountId,
        algoService.serviceEndpoint || providerUrl
      )),
    successRedirectUri: '',
    errorRedirectUri: '',
    responseRedirectUri: '',
    presentationDefinitionUri: ''
  }

  const policiesServer: PolicyServerInitiateComputeActionData[] = [
    ...datasetSessions,
    algorithmSession
  ]

  const maxJobDuration = selectedResources.jobDuration * 60

  const chainId =
    safeDatasets[0]?.asset.credentialSubject.chainId ??
    algorithm.credentialSubject.chainId

  const resources =
    selectedResources.mode === 'free'
      ? computeEnv.free.resources.map((res) => ({
          id: res.id,
          amount: selectedResources?.[res.id] || res.max
        }))
      : computeEnv.resources.map((res) => ({
          id: res.id,
          amount: selectedResources?.[res.id] || res.min
        }))
  return await ProviderInstance.initializeCompute(
    computeAssets,
    computeAlgo,
    computeEnv.id,
    paymentTokenAddress,
    maxJobDuration,
    providerUrl,
    consumerAddress,
    resources,
    chainId,
    policiesServer,
    null,
    queueMaxWaitTime,
    dockerRegistryAuth,
    computeOutput
  )
}

export async function getEncryptedFiles(
  files: any,
  chainId: number,
  providerUrl: string,
  signer: Signer
): Promise<string> {
  try {
    const filesForEncryption = {
      ...files,
      files: files.files.map((file: any) => {
        const cleanFile = { ...file }
        if (!cleanFile.type) cleanFile.type = 'url'
        return cleanFile
      })
    }
    const response = await encryptProviderData(
      filesForEncryption,
      chainId,
      providerUrl,
      signer
    )
    return response
  } catch (error) {
    const message = getErrorMessage(error.message)
    console.error('[getEncryptedFiles] Error:', {
      error,
      message,
      files: JSON.stringify(files),
      providerUrl,
      chainId
    })
    LoggerInstance.error('[Provider Encrypt] Error:', message)
    toast.error(i18n._(message))
    throw error
  }
}

export async function getFileDidInfo(
  did: string,
  serviceId: string,
  providerUrl: string,
  withChecksum = false
): Promise<FileInfo[]> {
  try {
    const response = await ProviderInstance.checkDidFiles(
      did,
      serviceId,
      providerUrl,
      withChecksum
    )
    return response
  } catch (error) {
    const message = i18n._('Failed to fetch file info from provider')
    LoggerInstance.warn('[Provider File Info] Request failed', {
      did,
      serviceId,
      error: error instanceof Error ? error.message : String(error)
    })
    throw new Error(`[Initialize check file did] Error: ${message}`)
  }
}

export async function getFileInfo(
  file: string,
  providerUrl: string,
  storageType: StorageType,
  headers?: KeyValuePair[],
  abi?: string,
  chainId?: number,
  method?: string,
  s3Config?: S3FileObject,
  withChecksum = false
): Promise<FileInfo[]> {
  let response: FileInfo[] = []
  const headersProvider: { [key: string]: string } = {}
  if (headers?.length) {
    headers.forEach((el) => {
      headersProvider[el.key] = el.value
    })
  }

  switch (storageType) {
    case 'ipfs': {
      const fileIPFS: IpfsFileObject = {
        type: 'ipfs',
        hash: file
      }
      try {
        response = await ProviderInstance.getFileInfo(
          fileIPFS,
          providerUrl,
          withChecksum
        )
      } catch (error: any) {
        const message = getErrorMessage(error.message)
        LoggerInstance.error('[Provider Get File info] Error:', message)
        toast.error(i18n._(message))
      }
      break
    }
    case 'arweave': {
      const fileArweave: ArweaveFileObject = {
        type: 'arweave',
        transactionId: file
      }
      try {
        response = await ProviderInstance.getFileInfo(
          fileArweave,
          providerUrl,
          withChecksum
        )
      } catch (error: any) {
        const message = getErrorMessage(error.message)
        LoggerInstance.error('[Provider Get File info] Error:', message)
        toast.error(i18n._(message))
      }
      break
    }
    case 's3': {
      try {
        if (!s3Config) {
          throw new Error('S3 configuration is required for S3 file validation')
        }
        response = await ProviderInstance.getFileInfo(
          s3Config,
          providerUrl,
          withChecksum
        )
      } catch (error: any) {
        const message = getErrorMessage(error.message)
        LoggerInstance.error('[S3 File Validation] Error:', message)
        toast.error(i18n._(message))
        throw error
      }
      break
    }
    case 'ftp': {
      const fileFtp: FtpFileObject = {
        type: 'ftp',
        url: file
      }
      try {
        response = await ProviderInstance.getFileInfo(
          fileFtp,
          providerUrl,
          withChecksum
        )
      } catch (error: any) {
        const message = getErrorMessage(error.message)
        LoggerInstance.error('[Provider Get File info] Error:', message)
        toast.error(i18n._(message))
      }
      break
    }
    default: {
      const fileUrl: UrlFileObject = {
        type: storageType === 'url' ? 'url' : storageType,
        url: file,
        headers: headersProvider,
        method: method || 'get'
      } as UrlFileObject
      try {
        response = await ProviderInstance.getFileInfo(
          fileUrl,
          providerUrl,
          withChecksum
        )
      } catch (error: any) {
        const message = getErrorMessage(error.message)
        LoggerInstance.error('[Provider Get File info] Error:', message)
        toast.error(i18n._(message))
      }
      break
    }
  }
  return response
}

export async function downloadFile(
  signer: Signer,
  asset: AssetExtended,
  service: Service,
  accessDetails: AccessDetails,
  accountId: string,
  verifierSessionId: string,
  validOrderTx?: string,
  userCustomParameters?: UserCustomParameters
) {
  let downloadUrl
  let fileName = `asset_${asset.id}.dat`

  const policyServer: PolicyServerInitiateActionData = {
    sessionId: verifierSessionId,
    successRedirectUri: ``,
    errorRedirectUri: ``,
    responseRedirectUri: ``,
    presentationDefinitionUri: ``
  }

  try {
    downloadUrl = await ProviderInstance.getDownloadUrl(
      asset.id,
      service.id,
      0,
      validOrderTx || accessDetails.validOrderTx,
      service.serviceEndpoint || customProviderUrl,
      signer,
      policyServer,
      userCustomParameters
    )
    const fileInfo: any = await getFileDidInfo(
      asset.id,
      service.id,
      service.serviceEndpoint || customProviderUrl
    )
    const mimeExtensionMap: Record<string, string> = {
      'application/json': 'json',
      'application/vnd.api+json': 'json',
      'text/csv': 'csv',
      'application/pdf': 'pdf',
      'image/png': 'png',
      'image/jpeg': 'jpg',
      'text/plain': 'txt',
      'application/octet-stream': 'bin'
    }

    if (Array.isArray(fileInfo) && fileInfo.length > 0) {
      const info = fileInfo[0]

      if (info.name) {
        fileName = info.name
      } else if (info.url) {
        fileName = info.url.split('/').pop() || fileName
      } else if (info.contentType) {
        const cleanContentType = info.contentType.split(';')[0].trim()
        const mappedExt = mimeExtensionMap[cleanContentType]

        if (mappedExt) {
          fileName = `asset_${asset.id}.${mappedExt}`
        } else {
          const guessed = cleanContentType.split('/').pop()
          fileName = `asset_${asset.id}.${guessed || 'dat'}`
        }
      }
    }

    fileName = fileName.replace(/[<>:"/\\|?*]+/g, '_')
  } catch (error) {
    const message = getErrorMessage(error.message)
    LoggerInstance.error('[Provider Get download url] Error:', message)
    toast.error(i18n._(message))
    return
  }

  try {
    const response = await fetch(downloadUrl)
    if (!response.ok) throw new Error('Failed to fetch file.')

    const blob = await response.blob()
    const blobUrl = window.URL.createObjectURL(blob)

    const link = document.createElement('a')
    link.href = blobUrl
    link.download = fileName
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    window.URL.revokeObjectURL(blobUrl)
  } catch (error) {
    const message = getErrorMessage(error.message)
    LoggerInstance.error('[Download File Error]', message)
    toast.error(i18n._(message))
  }
}

export async function checkValidProvider(
  providerUrl: string
): Promise<boolean> {
  try {
    const response = await ProviderInstance.isValidProvider(providerUrl)
    return response
  } catch (error) {
    const message = getErrorMessage(error.message)
    LoggerInstance.error('[Provider Check] Error:', message)
    toast.error(i18n._(message))
  }
}

export async function getComputeEnvironments(
  providerUrl: string,
  chainId: number
): Promise<ComputeEnvironment[]> {
  try {
    const response = await ProviderInstance.getComputeEnvironments(providerUrl)
    const computeEnvs = Array.isArray(response) ? response : response[chainId]

    return computeEnvs
  } catch (error) {
    LoggerInstance.error(`[getComputeEnvironments] ${error.message}`)
  }
}
