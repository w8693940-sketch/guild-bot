class UrchinApi {
  constructor({ apiKey, fetchImpl = fetch, baseUrl = 'https://api.urchin.gg' }) {
    this.apiKey = apiKey
    this.fetch = fetchImpl
    this.baseUrl = baseUrl.replace(/\/$/, '')
  }

  async getTags(player) {
    if (!this.apiKey) throw new Error('Urchin API key is not configured')
    const name = String(player || '').trim()
    if (!/^(?:[A-Za-z0-9_]{1,16}|[0-9a-f]{32}|[0-9a-f-]{36})$/i.test(name)) throw new Error('Enter a valid Minecraft username or UUID')
    const url = new URL(`${this.baseUrl}/v3/player/tags`)
    url.searchParams.set('player', name)
    const response = await this.fetch(url, {
      headers: { 'X-API-Key': this.apiKey, 'User-Agent': 'HypixelGuildBridge/1.0 (+https://urchin.gg/docs)' },
      signal: AbortSignal.timeout(10000)
    })
    if (response.status === 401) throw new Error('Urchin rejected the API key. Check URCHIN_API_KEY in the host settings.')
    if (response.status === 403) throw new Error('Urchin denied tag lookup for this API key.')
    if (response.status === 404) return { player: name, tags: [] }
    if (response.status === 429) throw new Error('Urchin rate limit reached; try again shortly.')
    if (!response.ok) throw new Error(`Urchin API returned HTTP ${response.status}`)
    const data = await response.json()
    const tags = Array.isArray(data) ? data : data.tags || data.player?.tags
    if (!Array.isArray(tags)) throw new Error('Urchin returned an unexpected tag response.')
    return { player: data.username || data.player?.username || name, tags }
  }

  formatTags(result) {
    if (!result.tags.length) return `Urchin tags for ${result.player}: none found.`
    const items = result.tags.slice(0, 5).map(tag => {
      if (typeof tag === 'string') return tag
      const type = tag.type || tag.name || tag.tag || 'Tag'
      const reason = tag.reason ? `: ${String(tag.reason).replace(/[\r\n]/g, ' ').slice(0, 36)}` : ''
      return `${String(type).slice(0, 24)}${reason}`
    })
    const suffix = result.tags.length > items.length ? ` +${result.tags.length - items.length}` : ''
    return `Urchin community tags ${result.player}: ${items.join(', ')}${suffix}`.slice(0, 170)
  }
}

module.exports = { UrchinApi }
