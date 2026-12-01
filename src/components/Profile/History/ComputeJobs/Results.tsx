import { Trans, useLingui } from '@lingui/react'
import { i18n } from '../../../../i18n/index'
import { getErrorMessage, LoggerInstance, Provider } from '@oceanprotocol/lib'
import type { ComputeResult, ComputeResultType } from '@oceanprotocol/lib'
import { ReactElement, useEffect, useMemo, useRef, useState } from 'react'
import Loader from '@shared/atoms/Loader'
import {
  cachePreview,
  getCachedPreview,
  clearPreviewCache
} from '@shared/FileViewer/previewCache'
import FileViewer from '@shared/FileViewer'
import { PreviewFile } from '@shared/FileViewer/fileTypes'
import { downloadBlob } from '@shared/FileViewer/FileToolbar'
import { ListItem } from '@shared/atoms/Lists'
import Tooltip from '@shared/atoms/Tooltip'
import IconEye from '@images/eye.svg'
import IconDownload from '@images/download2.svg'
import styles from './Results.module.css'
import FormHelp from '@shared/FormInput/Help'
import { contentPagesHistory as content } from '../../../../i18n/content'
import { useCancelToken } from '@hooks/useCancelToken'
import { getAsset } from '@utils/aquarius'
import { useAccount } from 'wagmi'
import { toast } from 'react-toastify'
import { prettySize } from '@components/@shared/FormInput/InputElement/FilesInput/utils'
import { customProviderUrl } from 'app.config.cjs'
import { Signer } from 'ethers'
import { useEthersSigner } from '@hooks/useEthersSigner'

type ComputeJobWithEnvironment = ComputeJobMetaData & {
  environment?: string
}

interface ResultDownloadItemProps {
  result: ComputeResult
  isPending: boolean
  isDisabled: boolean
  onDownload: () => void
  onPreview: () => void
}

function getDownloadButtonValue(type: ComputeResultType, name: string): string {
  const filename = name.split(/[\\/]/).pop()?.toLowerCase()
  if (filename === 'image.log') return i18n._('Image logs')
  if (filename === 'configuration.log') return i18n._('Configuration logs')
  if (filename === 'outputs.zip') return i18n._('Results')
  switch (type) {
    case 'algorithmLog':
      return i18n._('Algorithms logs')
    case 'configrationLog':
      return i18n._('Configuration logs')
    case 'publishLog':
      return i18n._('Publish logs')
    case 'output':
    default:
      return i18n._('RESULTS ({name})', { name })
  }
}

function getErrorMessageFromUnknown(error: unknown): string {
  return getErrorMessage(error instanceof Error ? error.message : String(error))
}

function getCompositeJobId(job: ComputeJobMetaData): string {
  const { environment } = job as ComputeJobWithEnvironment
  if (!environment) return job.jobId

  return `${environment.split('-')[0]}-${job.jobId}`
}

function ResultDownloadItem({
  result,
  isPending,
  isDisabled,
  onDownload,
  onPreview
}: ResultDownloadItemProps): ReactElement {
  useLingui()

  const label = getDownloadButtonValue(result.type, result.filename)
  const previewLabel = i18n._('Preview {name}', { name: result.filename })

  return (
    <div className={styles.resultRow}>
      <button
        type="button"
        className={styles.resultLabel}
        onClick={onPreview}
        disabled={isDisabled}
        title={previewLabel}
      >
        {label}
      </button>
      <span className={styles.resultSize}>{prettySize(result.filesize)}</span>
      <button
        className={`${styles.downloadButton} ${styles.previewButton}`}
        type="button"
        onClick={onPreview}
        disabled={isDisabled}
        aria-label={previewLabel}
        title={previewLabel}
        aria-busy={isPending}
      >
        {isPending ? <Loader noMargin /> : <IconEye aria-hidden="true" />}
      </button>
      <Tooltip
        className={styles.tooltipWrap}
        placement="top"
        trigger="mouseenter focusin"
        content={i18n._('Download {value0}', { value0: result.filename })}
      >
        <button
          type="button"
          className={styles.downloadButton}
          onClick={onDownload}
          disabled={isDisabled}
          aria-busy={isPending}
          aria-label={i18n._('Download {value0}', { value0: result.filename })}
        >
          <IconDownload aria-hidden="true" />
        </button>
      </Tooltip>
    </div>
  )
}

export default function Results({
  job
}: {
  job: ComputeJobMetaData
}): ReactElement {
  useLingui()

  const providerInstance = useMemo(() => new Provider(), [])
  const { address: accountId } = useAccount()
  const walletClient = useEthersSigner()

  const [datasetProvider, setDatasetProvider] = useState<string>()
  const [pendingIndex, setPendingIndex] = useState<number | null>(null)
  const newCancelToken = useCancelToken()
  const [preview, setPreview] = useState<{ file: PreviewFile; index: number }>()
  const activeRequest = useRef<AbortController>()
  useEffect(() => () => activeRequest.current?.abort(), [])

  useEffect(() => {
    activeRequest.current?.abort()
    setPreview(undefined)
  }, [accountId, job.jobId])

  useEffect(() => {
    clearPreviewCache()
    return () => clearPreviewCache()
  }, [accountId])

  function closePreview() {
    activeRequest.current?.abort()
    setPreview(undefined)
  }

  const isFinished = job.dateFinished !== null
  const results = Array.isArray(job.results) ? job.results : []

  useEffect(() => {
    async function getAssetMetadata() {
      if (job.assets && job.assets.length > 0) {
        const ddo = await getAsset(job.assets[0].documentId, newCancelToken())
        if (ddo?.credentialSubject?.services?.[0]?.serviceEndpoint) {
          setDatasetProvider(ddo.credentialSubject.services[0].serviceEndpoint)
        } else {
          setDatasetProvider(customProviderUrl)
        }
      } else {
        setDatasetProvider(customProviderUrl)
      }
    }
    getAssetMetadata()
  }, [job.assets, newCancelToken])

  async function downloadResults(resultIndex: number, previewOnly = false) {
    if (
      pendingIndex !== null ||
      !accountId ||
      !job ||
      !datasetProvider ||
      !walletClient
    )
      return

    const signer = walletClient as unknown as Signer
    const controller = new AbortController()
    activeRequest.current?.abort()
    activeRequest.current = controller
    setPendingIndex(resultIndex)
    try {
      const jobResultUrl = await providerInstance.getComputeResultUrl(
        datasetProvider,
        signer,
        getCompositeJobId(job),
        resultIndex
      )

      const jobResultMeta = job.results?.[resultIndex]
      const filename = jobResultMeta?.filename || `result_${resultIndex}`
      if (controller.signal.aborted) return
      const cacheKey = JSON.stringify([
        accountId,
        datasetProvider,
        getCompositeJobId(job),
        resultIndex
      ])
      if (previewOnly) {
        setPreview({
          file: {
            name: filename,
            url: jobResultUrl,
            cacheKey,
            size: jobResultMeta?.filesize
          },
          index: resultIndex
        })
        return
      }
      const cached = getCachedPreview(cacheKey, Number.MAX_SAFE_INTEGER)
      if (cached) {
        downloadBlob(cached.blob, filename)
        return
      }
      const response = await fetch(jobResultUrl, { signal: controller.signal })
      if (!response.ok) throw new Error('Failed to fetch file.')
      const blob = await response.blob()
      if (!controller.signal.aborted) {
        cachePreview(cacheKey, blob)
        downloadBlob(blob, filename)
      }
    } catch (error: unknown) {
      if (controller.signal.aborted) return
      const message = getErrorMessageFromUnknown(error)
      LoggerInstance.error('[Provider Get c2d results url] Error:', message)
      toast.error(i18n._(message))
    } finally {
      setPendingIndex(null)
    }
  }

  return (
    <div className={styles.results}>
      {preview && (
        <FileViewer
          file={preview.file}
          onClose={closePreview}
          onDownload={() => downloadResults(preview.index)}
        />
      )}
      <div className={styles.title}>
        <Trans id="Results" />
      </div>
      {isFinished ? (
        <ul className={styles.resultList}>
          {results.length > 0 ? (
            results.map((jobResult, i) =>
              jobResult.filename ? (
                <ListItem key={i}>
                  <ResultDownloadItem
                    result={jobResult}
                    isPending={pendingIndex === i}
                    isDisabled={pendingIndex !== null}
                    onDownload={() => downloadResults(i)}
                    onPreview={() => downloadResults(i, true)}
                  />
                </ListItem>
              ) : (
                <ListItem key={i}>
                  <Trans id="No results found." />
                </ListItem>
              )
            )
          ) : (
            <ListItem>
              <Trans id="No results found." />
            </ListItem>
          )}
        </ul>
      ) : (
        <p>
          {' '}
          <Trans id="Waiting for results..." />
        </p>
      )}
      <div className={styles.alert}>
        <div className={styles.rightAlert}></div>
        <div>
          <FormHelp className={styles.help}>{content.compute.storage}</FormHelp>
        </div>
      </div>
    </div>
  )
}
