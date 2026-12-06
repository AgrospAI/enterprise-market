import { isPublicRoutePath } from './isPublicRoute'

describe('isPublicRoutePath', () => {
  it('always allows the landing, auth and legal pages', () => {
    for (const path of [
      '/',
      '/about',
      '/privacy',
      '/privacy/cookies',
      '/auth/login',
      '/auth/callback',
      '/auth/callback?code=x&state=y'
    ]) {
      expect(isPublicRoutePath(path)).toBe(true)
    }
  })

  it('opens the catalogue to anonymous visitors by default', () => {
    for (const path of [
      '/search',
      '/search?text=grape',
      '/search/page/2',
      '/asset/did:ope:f906dde943dba326bfc67b069d362b551c6aed00987d4325e4e8c708bdd82085',
      '/asset/did:ope:f906dde9?section=metadata'
    ]) {
      expect(isPublicRoutePath(path)).toBe(true)
    }
  })

  it('keeps account and action pages behind the login gate', () => {
    for (const path of ['/profile', '/publish', '/bookmarks', '/publish/1']) {
      expect(isPublicRoutePath(path)).toBe(false)
    }
  })

  it('closes the catalogue again when the env flag disables it', () => {
    const options = { allowAnonymousCatalog: false }
    expect(isPublicRoutePath('/search', options)).toBe(false)
    expect(isPublicRoutePath('/asset/did:ope:abc', options)).toBe(false)
    // the rest of the public surface is unaffected
    expect(isPublicRoutePath('/', options)).toBe(true)
    expect(isPublicRoutePath('/auth/login', options)).toBe(true)
    expect(isPublicRoutePath('/profile', options)).toBe(false)
  })
})
