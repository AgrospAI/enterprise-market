import { createContext, Dispatch, SetStateAction, useContext } from 'react'
import { PreviewFile } from './fileTypes'

export interface ViewerLocation {
  file: PreviewFile
  folder?: string
  depth: number
  parents: ViewerLocation[]
}
export interface ViewerControls {
  downloadFolder?: () => Promise<void>
  size?: number
  html?: string
}
interface ViewerNavigation {
  location: ViewerLocation
  navigate: (location: ViewerLocation) => void
  setControls: Dispatch<SetStateAction<ViewerControls>>
}
export const ViewerNavigationContext =
  createContext<ViewerNavigation>(undefined)
export const useViewerNavigation = () => useContext(ViewerNavigationContext)
export function locationName(location: ViewerLocation): string {
  return (location.folder || location.file.name)
    .split(/[\\/]/)
    .filter(Boolean)
    .pop()
}
