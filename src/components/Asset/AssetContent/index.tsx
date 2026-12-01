import { Trans, useLingui } from '@lingui/react'
import { i18n } from '../../../i18n/index'
import {
  ReactElement,
  useState,
  useEffect,
  useMemo,
  useCallback,
  useRef
} from 'react'
import Markdown from '@shared/Markdown'
import MetaFull from './MetaFull'
import MetaSecondary from './MetaSecondary'
import AssetActions from '../AssetActions'
import { useUserPreferences } from '@context/UserPreferences'
import { useMarketMetadata } from '@context/MarketMetadata'
import Bookmark from './Bookmark'
import { useAsset } from '@context/Asset'
import Alert from '@shared/atoms/Alert'
import DebugOutput from '@shared/DebugOutput'
import MetaMain from './MetaMain'
import styles from './index.module.css'
import NetworkName from '@shared/NetworkName'
import { contentPurgatory as content } from '../../../i18n/content'
import RelatedAssets from '../RelatedAssets'
import Web3Feedback from '@components/@shared/Web3Feedback'
import { useAccount } from 'wagmi'
// import { decodePublish } from '@utils/invoice/publishInvoice'
import ServiceCard from './ServiceCard'
// import { getPdf } from '@utils/invoice/createInvoice'
import { AssetExtended } from 'src/@types/AssetExtended'
import { LanguageValueObject } from 'src/@types/ddo/LanguageValueObject'
import MetaInfo from './MetaMain/MetaInfo'
import EditIcon from '@images/edit.svg'
import ComputeJobs from '@components/@shared/ComputeJobs'
import Link from 'next/link'
import { useRouter } from 'next/router'
import { toast } from 'react-toastify'
import BoundingBoxPreview from '@shared/BoundingBoxPreview'
import RequestButton from '@components/AccessRequests/RequestButton'
import { isAddressWhitelisted } from '@utils/ddo'

export default function AssetContent({
  asset
}: {
  asset: AssetExtended
}): ReactElement {
  useLingui()

  const router = useRouter()
  const { isInPurgatory, purgatoryData, isOwner, isAssetNetwork } = useAsset()
  const { address: accountId, isConnected } = useAccount()
  const { allowExternalContent, debug } = useUserPreferences()
  const { appConfig } = useMarketMetadata()
  const [receipts] = useState([])
  const [nftPublisher, setNftPublisher] = useState<string>()
  const [selectedService, setSelectedService] = useState<number | undefined>()
  const isPublished = Boolean(asset?.indexedMetadata?.nft?.created)

  // const [loadingInvoice, setLoadingInvoice] = useState(false)
  // const [pdfUrl, setPdfUrl] = useState(null)
  // const [loadingInvoiceJson, setLoadingInvoiceJson] = useState(false)
  // const [jsonInvoice, setJsonInvoice] = useState(null)
  const [isDropdownOpen, setIsDropdownOpen] = useState(false)
  const [computeJobsRefetchTrigger, setComputeJobsRefetchTrigger] = useState(0)
  const [expanded, setExpanded] = useState(
    appConfig.assetDescriptionExpandedByDefault
  )
  const [showDdo, setShowDdo] = useState(false)
  const availableServices =
    asset.credentialSubject?.services
      ?.map((service, index) => ({ service, index }))
      .filter(
        ({ service }) =>
          service.state === 0 &&
          (isOwner || isAddressWhitelisted(asset, accountId, service))
      ) || []
  const requestService = asset.credentialSubject?.services?.find(
    (service) =>
      service.state === 0 && ['access', 'compute'].includes(service.type)
  )

  // Find compute service
  const computeServiceIndex = asset.credentialSubject?.services?.findIndex(
    (service) => service.type === 'compute'
  )
  const rerunJobQuery = useMemo(() => {
    const value = router.query.rerunJob ?? router.query.rerun
    if (typeof value === 'string') return value
    if (Array.isArray(value) && value.length > 0) return value[0]
    return null
  }, [router.query.rerunJob, router.query.rerun])
  const processedRerunJobRef = useRef<string | null>(null)

  const clearRerunQueryFromUrl = useCallback(() => {
    if (!router.isReady) return

    const [pathname, search = ''] = router.asPath.split('?')
    if (!search) return

    const params = new URLSearchParams(search)
    const hasRerunParam = params.has('rerunJob') || params.has('rerun')
    if (!hasRerunParam) return

    params.delete('rerunJob')
    params.delete('rerun')
    const nextUrl = params.toString()
      ? `${pathname}?${params.toString()}`
      : pathname
    router
      .replace(nextUrl, undefined, { shallow: true, scroll: false })
      .catch((error) => {
        console.error('Failed to clear rerun query param', error)
      })
  }, [router])

  useEffect(() => {
    if (rerunJobQuery) return
    processedRerunJobRef.current = null
  }, [rerunJobQuery])

  useEffect(() => {
    if (!router.isReady) return
    if (!rerunJobQuery) return
    if (processedRerunJobRef.current === rerunJobQuery) return

    processedRerunJobRef.current = rerunJobQuery

    if (Number(asset?.indexedMetadata?.nft?.state) !== 0) {
      toast.error(i18n._('Algorithm is not available.'))
      clearRerunQueryFromUrl()
      return
    }

    if (computeServiceIndex === undefined || computeServiceIndex < 0) {
      toast.error(i18n._('Algorithm is not available.'))
      clearRerunQueryFromUrl()
      return
    }

    setSelectedService(computeServiceIndex)
  }, [
    router.isReady,
    rerunJobQuery,
    computeServiceIndex,
    asset?.indexedMetadata?.nft?.state,
    clearRerunQueryFromUrl
  ])

  // async function handleGeneratePdf(id: string, tx: string) {
  //   try {
  //     setLoadingInvoice(true)
  //     let pdfUrlResponse: Blob[]
  //     if (!jsonInvoice) {
  //       const response = await decodePublish(
  //         id,
  //         tx,
  //         asset.credentialSubject.chainId
  //       )
  //       setJsonInvoice(jsonInvoice)
  //       pdfUrlResponse = await getPdf([response])
  //     } else {
  //       pdfUrlResponse = await getPdf([jsonInvoice])
  //     }
  //     if (pdfUrlResponse.length > 0) {
  //       setPdfUrl(pdfUrlResponse[0])
  //     }
  //   } catch (error) {
  //     // Handle error
  //     console.error('Error:', error)
  //   } finally {
  //     setLoadingInvoice(false)
  //   }
  // }

  // async function handleGenerateJson(id: string, tx: string) {
  //   try {
  //     setLoadingInvoiceJson(true)
  //     if (!jsonInvoice) {
  //       const response = await decodePublish(
  //         id,
  //         tx,
  //         asset.credentialSubject.chainId
  //       )
  //       setJsonInvoice(response)
  //     }
  //   } catch (error) {
  //     // Handle error
  //     console.error('Error:', error)
  //   } finally {
  //     setLoadingInvoiceJson(false)
  //   }
  // }

  useEffect(() => {
    if (!receipts.length) return

    const publisher = receipts?.find((e) => e.type === 'METADATA_CREATED')
      ?.indexedMetadata.nft?.owner
    setNftPublisher(publisher)
  }, [receipts])

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        isDropdownOpen &&
        !(event.target as Element).closest(`.${styles.invoiceDropdown}`)
      ) {
        setIsDropdownOpen(false)
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [isDropdownOpen])

  const spatial =
    asset.credentialSubject?.metadata?.additionalInformation?.['dct:spatial']

  const isDescriptionIsString =
    typeof asset.credentialSubject?.metadata?.description === 'string'
  return (
    <>
      <article className={styles.grid}>
        <div>
          <div className={styles.metaMenu}>
            {' '}
            <MetaMain asset={asset} />
            <Bookmark did={asset.id} />
          </div>
          <div className={styles.content}>
            <div className={styles.publisherInfo}>
              <MetaInfo asset={asset} nftPublisher={nftPublisher} />
            </div>
            <span className={styles.assetName}>
              {asset.credentialSubject?.metadata?.name || ''}
            </span>
            {isInPurgatory === true ? (
              <Alert
                title={content.asset.title}
                badge={i18n._('Reason: {value0}', {
                  value0: purgatoryData?.reason
                })}
                text={content.asset.description}
                state="error"
              />
            ) : isDescriptionIsString ? (
              <>
                <div className={styles.descriptionWrapper}>
                  <div
                    className={`${styles.description} ${
                      expanded ? styles.expanded : styles.collapsed
                    }`}
                  >
                    <Markdown
                      text={
                        asset.credentialSubject?.metadata?.description[
                          '@value'
                        ] || ''
                      }
                      blockImages={!allowExternalContent}
                    />
                  </div>

                  {asset.credentialSubject?.metadata?.description['@value']
                    ?.length > 80 && (
                    <span
                      className={styles.toggle}
                      onClick={() => setExpanded(!expanded)}
                    >
                      {expanded ? i18n._('Show less') : i18n._('Show more')}
                    </span>
                  )}
                </div>
                <MetaSecondary ddo={asset} />
              </>
            ) : (
              <>
                <div className={styles.descriptionWrapper}>
                  <div
                    className={`${styles.description} ${
                      expanded ? styles.expanded : styles.collapsed
                    }`}
                  >
                    <Markdown
                      text={
                        (
                          asset.credentialSubject?.metadata
                            ?.description as LanguageValueObject
                        )['@value'] || ''
                      }
                      blockImages={!allowExternalContent}
                    />
                  </div>

                  {(
                    asset.credentialSubject?.metadata
                      ?.description as LanguageValueObject
                  )['@value']?.length > 80 && (
                    <span
                      className={styles.toggle}
                      onClick={() => setExpanded(!expanded)}
                    >
                      {expanded ? i18n._('Show less') : i18n._('Show more')}
                    </span>
                  )}
                </div>
                <MetaSecondary ddo={asset} />
              </>
            )}
            <MetaFull ddo={asset} />
            {debug === true ? (
              <DebugOutput title={i18n._('DDO')} output={asset} />
            ) : (
              <>
                {showDdo ? (
                  <DebugOutput
                    output={asset}
                    headerLeft={
                      <button
                        type="button"
                        className={`${styles.ddoToggleButton} ${styles.ddoToggleButtonInline}`}
                        onClick={() => setShowDdo((isVisible) => !isVisible)}
                        aria-expanded={showDdo}
                      >
                        <Trans id="DDO" />{' '}
                      </button>
                    }
                  />
                ) : (
                  <button
                    type="button"
                    className={styles.ddoToggleButton}
                    onClick={() => setShowDdo((isVisible) => !isVisible)}
                    aria-expanded={showDdo}
                  >
                    <Trans id="DDO" />{' '}
                  </button>
                )}
              </>
            )}
          </div>
          {isPublished &&
            computeServiceIndex !== undefined &&
            computeServiceIndex >= 0 && (
              <ComputeJobs
                asset={asset}
                refetchTrigger={computeJobsRefetchTrigger}
              />
            )}
        </div>

        <div className={styles.actions}>
          <NetworkName
            networkId={asset.credentialSubject?.chainId}
            className={styles.network}
          />
          <Web3Feedback accountId={accountId} isAssetNetwork={isAssetNetwork} />
          {spatial?.['dcat:bbox']?.['@value'] && (
            <BoundingBoxPreview
              wkt={spatial['dcat:bbox']['@value']}
              label={spatial['skos:prefLabel']}
            />
          )}
          {!asset.accessDetails ? (
            <p>
              <Trans id="Loading access details..." />
            </p>
          ) : (
            <>
              {asset?.indexedMetadata?.nft?.state === 0 ? (
                selectedService === undefined ? (
                  <div className={styles.serviceDisplay}>
                    <h4>
                      <Trans id="Services" />
                    </h4>
                    <div className={styles.servicesGrid}>
                      {availableServices.map(({ service, index }) => {
                        const isPublished = Boolean(
                          asset?.indexedMetadata?.nft?.created
                        )
                        const isClickable =
                          isAssetNetwork && isConnected && isPublished

                        return (
                          <div
                            key={service.id}
                            onClick={() => {
                              if (!isClickable) return
                              setSelectedService(index)
                            }}
                            className={`
                ${
                  isClickable
                    ? i18n._('cursor-pointer hover:opacity-100')
                    : i18n._('opacity-50 cursor-not-allowed')
                }
              `}
                          >
                            <ServiceCard
                              service={service}
                              accessDetails={asset.accessDetails[index]}
                              onClick={() => {}}
                              isClickable={isPublished}
                            />
                          </div>
                        )
                      })}
                      <RequestButton asset={asset} service={requestService} />
                    </div>
                  </div>
                ) : (
                  <AssetActions
                    asset={asset}
                    service={asset.credentialSubject?.services[selectedService]}
                    accessDetails={asset.accessDetails[selectedService]}
                    serviceIndex={selectedService}
                    handleBack={() => setSelectedService(undefined)}
                    onComputeJobCreated={() =>
                      setComputeJobsRefetchTrigger((prev) => prev + 1)
                    }
                  />
                )
              ) : (
                <h4>
                  {asset?.indexedMetadata?.nft?.owner === accountId
                    ? i18n._('You are the asset owner.')
                    : i18n._('Services cannot be ordered.')}
                </h4>
              )}
            </>
          )}
          {isOwner && isAssetNetwork && isConnected && (
            <div className={styles.ownerButtonsContainer}>
              <Link
                href={`/asset/${asset.id}/edit`}
                className={styles.editButton}
              >
                <EditIcon className={styles.editIcon} />
                <Trans id="Edit Asset" />{' '}
              </Link>

              {/* <div
                className={`${styles.invoiceDropdown} ${
                  isDropdownOpen ? styles.open : ''
                }`}
              >
                <button
                  className={styles.invoiceButton}
                  onClick={() => setIsDropdownOpen(!isDropdownOpen)}
                >
                  Generate Publish Invoice
                  <div className={styles.dropdownArrow} />
                </button>

                <div className={styles.dropdownMenu}>
                  {pdfUrl ? (
                    <a
                      href={URL.createObjectURL(pdfUrl)}
                      download={`${asset.id}.pdf`}
                      className={styles.dropdownItem}
                      onClick={() => setIsDropdownOpen(false)}
                    >
                      Download PDF
                    </a>
                  ) : (
                    <button
                      className={styles.dropdownItem}
                      onClick={() => {
                        handleGeneratePdf(
                          asset.id,
                          asset.indexedMetadata?.event.txid
                        )
                        setIsDropdownOpen(false)
                      }}
                      disabled={loadingInvoice}
                    >
                      {loadingInvoice ? (
                        <span className={styles.loadingText}>
                          Generating PDF...
                        </span>
                      ) : (
                        'Generate PDF'
                      )}
                    </button>
                  )}

                  {jsonInvoice ? (
                    <a
                      href={`data:text/json;charset=utf-8,${encodeURIComponent(
                        JSON.stringify(jsonInvoice)
                      )}`}
                      download={`${asset.id}.json`}
                      className={styles.dropdownItem}
                      onClick={() => setIsDropdownOpen(false)}
                    >
                      Download JSON
                    </a>
                  ) : (
                    <button
                      className={styles.dropdownItem}
                      onClick={() => {
                        handleGenerateJson(
                          asset.id,
                          asset.indexedMetadata?.event.txid
                        )
                        setIsDropdownOpen(false)
                      }}
                      disabled={loadingInvoiceJson}
                    >
                      {loadingInvoiceJson ? (
                        <span className={styles.loadingText}>
                          Generating JSON...
                        </span>
                      ) : (
                        'Generate JSON'
                      )}
                    </button>
                  )}
                </div>
              </div> */}
            </div>
          )}
        </div>
      </article>
      <RelatedAssets />

      {/* ComputeWizard Full-Page Overlay */}
      {/* {showComputeWizard && selectedService !== undefined && (
        <div className={styles.computeWizardOverlay}>
          <div className={styles.computeWizardContainer}>
            <div className={styles.computeWizardHeader}>
              <button
                className={styles.closeButton}
                onClick={() => {
                  setShowComputeWizard(false)
                  setSelectedService(undefined)
                }}
              >
                ✕ Close
              </button>
            </div>
            <ComputeWizard
              asset={asset}
              service={asset.credentialSubject?.services[selectedService]}
              accessDetails={asset.accessDetails[selectedService]}
              accountId={accountId}
              signer={signer}
              dtBalance={dtBalance || '0'}
              file={fileMetadata}
              isAccountIdWhitelisted={isAccountIdWhitelisted || false}
            />
          </div>
        </div>
      )} */}
    </>
  )
}
