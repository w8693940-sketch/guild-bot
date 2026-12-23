const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

function accountHash(username) {
  return crypto.createHash('sha1').update(String(username || ''), 'binary').digest('hex').slice(0, 6)
}

function cacheFile(cacheDir, username, suffix) {
  return path.join(cacheDir, `${accountHash(username)}_${suffix}-cache.json`)
}

function writeAuthToken({ cacheDir, username, token, tokenType = 'refresh', authTitle, authFlow = 'live', expiresInMs = 0 }) {
  if (!String(username || '').trim()) throw new Error('A cache username is required')
  if (!String(token || '').trim()) throw new Error('An access or refresh token is required')
  if (!String(authTitle || '').trim()) throw new Error('The Microsoft OAuth client id is required')
  if (!['access', 'refresh'].includes(tokenType)) throw new Error('Token type must be access or refresh')
  if (!['live', 'msal'].includes(authFlow)) throw new Error('Auth flow must be live or msal')
  if (tokenType === 'refresh') throw new Error('Use the flow-specific refresh-token exchange function')
  fs.mkdirSync(cacheDir, { recursive: true, mode: 0o700 })
  const hash = accountHash(username)
  const tokenPath = cacheFile(cacheDir, username, authFlow)
  const configPath = path.join(cacheDir, `${hash}_auth-cache.json`)
  const tokenText = String(token).trim()
  if (authFlow === 'live') {
    writePrivateJson(tokenPath, { token: {
      token_type: 'bearer', expires_in: tokenType === 'access' ? Math.max(1000, Number(expiresInMs) || 3600000) : 0,
      scope: 'XboxLive.signin XboxLive.offline_access', access_token: tokenType === 'access' ? tokenText : undefined,
      // access-only cache shim: valid until expiry, then Microsoft login is required.
      refresh_token: tokenText, obtainedOn: Date.now()
    } })
  } else {
    writePrivateJson(tokenPath, buildMsalCache({ token: tokenText, tokenType, authTitle, expiresInMs }))
  }
  writePrivateJson(configPath, { authTitle: String(authTitle).trim(), flow: authFlow })
  return { tokenPath, configPath }
}

async function exchangeMsalRefreshToken({ cacheDir, username, refreshToken, authTitle, fetchImpl }) {
  if (!String(username || '').trim()) throw new Error('A cache username is required')
  if (!String(refreshToken || '').trim()) throw new Error('A refresh token is required')
  if (!String(authTitle || '').trim()) throw new Error('The Microsoft OAuth client id is required')
  const { PublicClientApplication } = require('@azure/msal-node')
  let serialized = '{}'
  const cachePlugin = {
    beforeCacheAccess: async context => context.tokenCache.deserialize(serialized),
    afterCacheAccess: async context => { if (context.cacheHasChanged) serialized = context.tokenCache.serialize() }
  }
  const app = new PublicClientApplication({ auth: { clientId: String(authTitle).trim(), authority: 'https://login.microsoftonline.com/consumers' }, cache: { cachePlugin } })
  await app.acquireTokenByRefreshToken({ refreshToken: String(refreshToken).trim(), scopes: ['XboxLive.signin', 'offline_access'] })
  const tokenCache = JSON.parse(app.getTokenCache().serialize())
  const hasAccess = Object.values(tokenCache.AccessToken || {}).some(token => token.client_id === authTitle)
  const hasRefresh = Object.values(tokenCache.RefreshToken || {}).some(token => token.client_id === authTitle)
  if (!hasAccess || !hasRefresh) throw new Error('Microsoft accepted the refresh token but did not return a usable Xbox token cache')
  fs.mkdirSync(cacheDir, { recursive: true, mode: 0o700 })
  const tokenPath = cacheFile(cacheDir, username, 'msal')
  const configPath = path.join(cacheDir, `${accountHash(username)}_auth-cache.json`)
  writePrivateJson(tokenPath, tokenCache)
  writePrivateJson(configPath, { authTitle: String(authTitle).trim(), flow: 'msal' })
  return { tokenPath, configPath }
}

async function exchangeLiveRefreshToken({ cacheDir, username, refreshToken, authTitle, fetchImpl = fetch }) {
  if (!String(username || '').trim()) throw new Error('A cache username is required')
  if (!String(refreshToken || '').trim()) throw new Error('A refresh token is required')
  if (!String(authTitle || '').trim()) throw new Error('The Microsoft OAuth client id is required')
  const response = await fetchImpl('https://login.live.com/oauth20_token.srf', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: String(authTitle).trim(),
      grant_type: 'refresh_token',
      refresh_token: String(refreshToken).trim(),
      scope: 'service::user.auth.xboxlive.com::MBI_SSL'
    }),
    signal: AbortSignal.timeout(10000)
  })
  const result = await response.json()
  if (!response.ok || result.error) {
    const reason = result.error_description || result.error || `HTTP ${response.status}`
    throw new Error(`Microsoft rejected this refresh token for the selected client/scope: ${reason}`)
  }
  if (!result.access_token || !result.refresh_token) throw new Error('Microsoft did not return usable access and refresh tokens')
  fs.mkdirSync(cacheDir, { recursive: true, mode: 0o700 })
  const tokenPath = cacheFile(cacheDir, username, 'live')
  const configPath = path.join(cacheDir, `${accountHash(username)}_auth-cache.json`)
  const expiresIn = normalizeExpiresIn(result.expires_in)
  writePrivateJson(tokenPath, { token: { ...result, expires_in: expiresIn, obtainedOn: Date.now() } })
  writePrivateJson(configPath, { authTitle: String(authTitle).trim(), flow: 'live' })
  return { tokenPath, configPath }
}

function buildMsalCache({ token, tokenType, authTitle, expiresInMs = 3600000 }) {
  const now = Math.floor(Date.now() / 1000)
  const expiresOn = now + Math.max(1, Math.floor((Number(expiresInMs) || 3600000) / 1000))
  const homeAccountId = 'imported-token'
  const common = { home_account_id: homeAccountId, environment: 'login.microsoftonline.com', client_id: String(authTitle).trim(), realm: 'consumers' }
  const key = `${homeAccountId}-login.microsoftonline.com-${String(authTitle).trim()}-consumers`
  return {
    Account: {},
    AccessToken: { [`${key}-XboxLive.signin`]: { ...common, credential_type: 'AccessToken', secret: String(token), target: 'XboxLive.signin offline_access', cached_at: String(now), expires_on: String(expiresOn), extended_expires_on: String(expiresOn), token_type: 'Bearer' } },
    // prismarine-auth checks that a refresh-token entry exists before using its cached access token.
    // For access-only imports this entry intentionally expires with that access token; it is not renewable.
    RefreshToken: { [key]: { ...common, credential_type: 'RefreshToken', secret: String(token), target: 'XboxLive.signin offline_access' } }
  }
}

function readAuthSettings(cacheDir, username) {
  try {
    const config = JSON.parse(fs.readFileSync(path.join(cacheDir, `${accountHash(username)}_auth-cache.json`), 'utf8'))
    return config && typeof config === 'object' ? config : null
  } catch { return null }
}

function readAuthTitle(cacheDir, username) { return readAuthSettings(cacheDir, username)?.authTitle || null }

function writePrivateJson(file, value) {
  const temporary = `${file}.${process.pid}.tmp`
  fs.writeFileSync(temporary, `${JSON.stringify(value)}\n`, { mode: 0o600 })
  fs.renameSync(temporary, file)
}

function extractAuthToken(input, preferredUsername) {
  const text = String(input || '').trim()
  if (!text) throw new Error('The export is empty')
  let parsed
  try { parsed = JSON.parse(text) } catch {}
  if (parsed !== undefined) {
    const found = []
    const visit = (value, inherited = {}) => {
      if (Array.isArray(value)) { for (const item of value) visit(item, inherited); return }
      if (!value || typeof value !== 'object') return
      const current = { ...inherited }
      current.username = value.username || value.email || value.ign || value.profileName || value.accountName || current.username
      current.authTitle = value.client_id || value.clientId || value.oauthClientId || current.authTitle
      current.authFlow = value.flow || value.authFlow || current.authFlow
      current.scope = value.scope || current.scope
      current.expiresIn = normalizeExpiresIn(value.expires_in ?? value.expiresIn ?? current.expiresIn)
      const refresh = value.refresh_token || value.refreshToken || value.refresh
      const access = value.access_token || value.accessToken || value.access
      const metadata = { username: current.username, authTitle: current.authTitle, expiresIn: current.expiresIn, authFlow: current.authFlow || (/XboxLive\.signin/i.test(current.scope || '') ? 'msal' : null) }
      if (typeof refresh === 'string' && refresh.trim()) found.push({ ...metadata, token: refresh.trim(), tokenType: 'refresh' })
      else if (typeof access === 'string' && access.trim()) found.push({ ...metadata, token: access.trim(), tokenType: 'access' })
      for (const [key, child] of Object.entries(value)) {
        if (child && typeof child === 'object') visit(child, current)
        else if (['access_token', 'accessToken', 'access'].includes(key) && typeof child === 'string' && child.trim()) {
          found.push({ ...metadata, token: child.trim(), tokenType: 'access' })
        } else if (['refresh_token', 'refreshToken', 'refresh'].includes(key) && typeof child === 'string' && child.trim()) {
          found.push({ ...metadata, token: child.trim(), tokenType: 'refresh' })
        }
      }
    }
    visit(parsed)
    const unique = [...new Map(found.map(item => [`${item.tokenType}:${item.token}`, item])).values()]
    if (!unique.length) throw new Error('No access_token or refresh_token field was found in the export')
    const matches = unique.filter(item => item.username && item.username.toLowerCase() === String(preferredUsername || '').toLowerCase())
    const candidates = matches.length ? matches : unique
    const identities = new Set(candidates.map(item => String(item.username || 'single-account').toLowerCase()))
    if (identities.size === 1) return candidates.find(item => item.tokenType === 'refresh') || candidates[0]
    throw new Error('The export contains multiple accounts; export one account at a time or match the cache username to an account username/email')
  }

  const pair = text.match(/(?:^|[;\r\n])\s*(?:refresh_token|refreshToken|refresh)\s*=\s*([^;\r\n]+)/i)
  if (pair) return { token: pair[1].trim(), tokenType: 'refresh', username: null, authTitle: null, authFlow: null }
  const accessPair = text.match(/(?:^|[;\r\n])\s*(?:access_token|accessToken|access)\s*=\s*([^;\r\n]+)/i)
  if (accessPair) return { token: accessPair[1].trim(), tokenType: 'access', username: null, authTitle: null, authFlow: null }
  if (/^\S{24,}$/.test(text)) return { token: text, tokenType: null, username: null, authTitle: null, authFlow: null }
  throw new Error('Could not recognize this export. Use JSON with an access_token or refresh_token field, a matching key=value line, or a single raw token.')
}

function normalizeExpiresIn(value) {
  if (value == null || value === '') return 3600000
  const number = Number(value)
  if (!Number.isFinite(number) || number <= 0) return 3600000
  return number < 100000 ? number * 1000 : number
}

module.exports = { accountHash, writeAuthToken, exchangeMsalRefreshToken, exchangeLiveRefreshToken, buildMsalCache, readAuthTitle, readAuthSettings, extractAuthToken }
