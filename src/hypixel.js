const logger = require('./logger')

class HypixelApi {
  constructor({ apiKey, db, cacheTtlMs = 60000, fetchImpl = fetch }) {
    this.apiKey = apiKey
    this.db = db
    this.cacheTtlMs = cacheTtlMs
    this.fetch = fetchImpl
    this.inflight = new Map()
    this.lastStatus = 'unknown'
    this.lastRequestAt = 0
  }

  async request(url) {
    if (!this.apiKey) throw new Error('Hypixel API key is not configured')
    const response = await this.fetch(url, { headers: { 'API-Key': this.apiKey }, signal: AbortSignal.timeout(10000) })
    this.lastRequestAt = Date.now()
    if (response.status === 429) throw new Error('Hypixel API rate limit reached; try again shortly')
    if (!response.ok) throw new Error(`Hypixel API returned HTTP ${response.status}`)
    const json = await response.json()
    if (!json.success) throw new Error(json.cause || 'Hypixel API request failed')
    this.lastStatus = 'ok'
    return json
  }

  async resolveUuid(username) {
    if (/^[0-9a-f]{32}$/i.test(username)) return { uuid: username.toLowerCase(), username }
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(username)) return { uuid: username.replaceAll('-', '').toLowerCase(), username }
    if (!/^[A-Za-z0-9_]{1,16}$/.test(username)) throw new Error('Enter a valid Minecraft username')
    const response = await this.fetch(`https://api.mojang.com/users/profiles/minecraft/${encodeURIComponent(username)}`, { signal: AbortSignal.timeout(8000) })
    if (response.status === 404) throw new Error(`Player “${username}” was not found`)
    if (!response.ok) throw new Error(`Username lookup returned HTTP ${response.status}`)
    const player = await response.json()
    if (!player?.id) throw new Error(`Player “${username}” was not found`)
    return { uuid: player.id, username: player.name || username }
  }

  async getPlayer(username) {
    const resolved = await this.resolveUuid(username)
    const cached = this.db.prepare('SELECT payload, expires_at FROM stats_cache WHERE uuid = ?').get(resolved.uuid)
    if (cached && cached.expires_at > Date.now()) return JSON.parse(cached.payload)
    if (this.inflight.has(resolved.uuid)) return this.inflight.get(resolved.uuid)
    const work = (async () => {
      try {
        const data = await this.request(`https://api.hypixel.net/v2/player?uuid=${encodeURIComponent(resolved.uuid)}`)
        if (!data.player) throw new Error(`No Hypixel profile found for ${resolved.username}`)
        const result = normalizePlayer(data.player, resolved)
        this.db.prepare('INSERT OR REPLACE INTO stats_cache(uuid, username, payload, expires_at) VALUES (?, ?, ?, ?)')
          .run(resolved.uuid, result.username, JSON.stringify(result), Date.now() + this.cacheTtlMs)
        return result
      } catch (error) {
        this.lastStatus = 'error'
        throw error
      } finally { this.inflight.delete(resolved.uuid) }
    })()
    this.inflight.set(resolved.uuid, work)
    return work
  }

  async getGuild() {
    if (!/^[A-Za-z0-9-]{8,40}$/.test(this.guildId || '')) throw new Error('GUILD_ID must be a Hypixel guild UUID')
    return this.request(`https://api.hypixel.net/v2/guild?id=${encodeURIComponent(this.guildId)}`)
  }
}

function normalizePlayer(player, resolved) {
  const stats = player.stats || {}
  const bw = stats.Bedwars || {}
  const sw = stats.SkyWars || {}
  const duels = stats.Duels || {}
  const ratio = (a, b) => b > 0 ? a / b : null
  const bwLevel = Number(bw.Experience || 0) >= 0 ? bedwarsLevel(Number(bw.Experience || 0)) : null
  const swLevel = Number(sw.level || 0)
  const uuid = String(player.uuid || resolved.uuid).replaceAll('-', '')
  return {
    uuid,
    username: player.displayname || resolved.username,
    rank: rankName(player),
      networkLevel: player.networkExp == null ? null : Math.floor((Math.sqrt(2 * Number(player.networkExp) + 30625) - 125) / 10),
    bedwars: {
      level: bw.Experience == null ? null : bwLevel, wins: numeric(bw.wins_bedwars), losses: numeric(bw.losses_bedwars),
      winLoss: ratio(numeric(bw.wins_bedwars), numeric(bw.losses_bedwars)),
      kills: numeric(bw.kills_bedwars), deaths: numeric(bw.deaths_bedwars),
      kd: ratio(numeric(bw.kills_bedwars), numeric(bw.deaths_bedwars)),
      finalKills: numeric(bw.final_kills_bedwars), finalDeaths: numeric(bw.final_deaths_bedwars),
      fkdr: ratio(numeric(bw.final_kills_bedwars), numeric(bw.final_deaths_bedwars)),
      bedsBroken: numeric(bw.beds_broken_bedwars), bedsLost: numeric(bw.beds_lost_bedwars), winstreak: null
    },
    skywars: {
      level: sw.level == null ? null : swLevel, wins: numeric(sw.wins), losses: numeric(sw.losses),
      winLoss: ratio(numeric(sw.wins), numeric(sw.losses)), kills: numeric(sw.kills), deaths: numeric(sw.deaths),
      kd: ratio(numeric(sw.kills), numeric(sw.deaths)), souls: numeric(sw.souls)
    },
    duels: { wins: numeric(duels.wins), losses: numeric(duels.losses), winLoss: ratio(numeric(duels.wins), numeric(duels.losses)), kills: numeric(duels.kills), deaths: numeric(duels.deaths), kd: ratio(numeric(duels.kills), numeric(duels.deaths)) },
    fetchedAt: Date.now()
  }
}

function numeric(value) { if (value == null || value === '') return null; const n = Number(value); return Number.isFinite(n) ? n : null }
function bedwarsLevel(exp) {
  if (exp < 0) return 0
  let level = Math.floor(exp / 487000) * 100
  let left = exp % 487000
  for (const step of [500, 500, 1000]) {
    if (left <= 0) break
    const earned = Math.min(left, step); level += earned / step; left -= earned
  }
  return Math.floor(level + left / 2500)
}
function rankName(p) {
  if (p.rank && p.rank !== 'NORMAL') return p.rank
  if (p.monthlyPackageRank === 'SUPERSTAR') return 'MVP++'
  const rank = p.newPackageRank || p.packageRank
  return ({ MVP_PLUS: 'MVP+', MVP: 'MVP', VIP_PLUS: 'VIP+', VIP: 'VIP' })[rank] || 'None'
}
module.exports = { HypixelApi, normalizePlayer, bedwarsLevel, rankName }
