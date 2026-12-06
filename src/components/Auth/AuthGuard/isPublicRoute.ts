export type PublicRouteOptions = {
  /**
   * When true (default) the catalogue — search results and asset detail pages —
   * renders without a session. Set NEXT_PUBLIC_ANONYMOUS_CATALOG=false to put
   * every catalogue route behind the login gate again.
   */
  allowAnonymousCatalog?: boolean
}

const exactPublicPaths = [
  '/',
  '/auth/login',
  '/auth/callback',
  '/about',
  '/privacy'
]

/**
 * Routes that render without a session. Catalogue browsing is anonymous by
 * default; acting on an asset (ordering, computing, editing) still goes through
 * the wallet/SSI flow and prompts for login there.
 *
 * Pure function, so the policy is pinned down by a unit test.
 */
export function isPublicRoutePath(
  asPath: string,
  { allowAnonymousCatalog = true }: PublicRouteOptions = {}
): boolean {
  const path = asPath.split('?')[0]

  if (exactPublicPaths.includes(path)) {
    return true
  }

  if (path.startsWith('/privacy/')) {
    return true
  }

  if (path.startsWith('/auth/')) {
    return true
  }

  if (
    allowAnonymousCatalog &&
    (path === '/search' || path.startsWith('/search/'))
  ) {
    return true
  }

  if (allowAnonymousCatalog && path.startsWith('/asset/')) {
    return true
  }

  return false
}
