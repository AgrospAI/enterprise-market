import { useCallback, useMemo, useState } from 'react'
import Modal from '@shared/atoms/Modal'
import FilePreview from './FilePreview'
import ViewerIcon from './ViewerIcon'
import FileToolbar from './FileToolbar'
import { PreviewFile } from './fileTypes'
import {
  locationName,
  ViewerControls,
  ViewerLocation,
  ViewerNavigationContext
} from './navigation'
import styles from './index.module.css'

export default function FileViewer({
  file,
  onClose,
  onDownload
}: {
  file: PreviewFile
  onClose: () => void
  onDownload?: () => Promise<void>
}) {
  const [location, setLocation] = useState<ViewerLocation>({
    file,
    depth: 0,
    parents: []
  })
  const [controls, setControls] = useState<ViewerControls>({})
  const navigate = useCallback((next: ViewerLocation) => {
    setControls({})
    setLocation(next)
  }, [])
  const context = useMemo(
    () => ({ location, navigate, setControls }),
    [location, navigate]
  )
  const path = [...location.parents, location].map(locationName).join(' > ')
  return (
    <ViewerNavigationContext.Provider value={context}>
      <Modal
        title={path}
        compact
        closeIcon={<ViewerIcon name="close" />}
        isOpen
        onToggleModal={onClose}
        className={styles.modal}
        headerContent={
          <FileToolbar
            key={path}
            file={location.file}
            location={location}
            onNavigate={navigate}
            onBack={onClose}
            rootFile={file}
            onDownload={onDownload}
            controls={controls}
          />
        }
      >
        <div className={styles.content}>
          <FilePreview
            key={
              location.file.cacheKey || location.file.url || location.file.name
            }
            file={location.file}
            depth={location.depth}
          />
        </div>
      </Modal>
    </ViewerNavigationContext.Provider>
  )
}
