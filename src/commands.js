const { formatGame, formatCompare } = require('./format')
const aliases = { bw: 'bedwars', bedwars: 'bedwars', sw: 'skywars', skywars: 'skywars', duels: 'duels', stats: 'stats', level: 'level', compare: 'compare', top: 'top', tags: 'tags', help: 'help' }
function parseCommand(message) {
  const text = String(message).trim()
  if (!text.startsWith('!')) return null
  const [raw, ...args] = text.slice(1).split(/\s+/)
  const command = aliases[(raw || '').toLowerCase()]
  return command ? { command, args } : { command: 'unknown', args: [raw, ...args] }
}
class Cooldowns {
  constructor(defaultMs = 5000, overrides = {}) { this.defaultMs = defaultMs; this.overrides = overrides; this.last = new Map() }
  check(player, command, now = Date.now()) {
    const key = `${String(player).toLowerCase()}:${this.overrides[command] ? command : 'global'}`
    const duration = this.overrides[command] ?? this.defaultMs
    const until = (this.last.get(key) || 0) + duration
    if (now < until) return { allowed: false, remainingMs: until - now }
    this.last.set(key, now)
    if (this.last.size > 2000) for (const [k, t] of this.last) if (now - t > 3600000) this.last.delete(k)
    return { allowed: true, remainingMs: 0 }
  }
}
const HELP = '!bedwars [player], !bw [player], !skywars [player], !sw [player], !duels [player], !stats [player], !level [player], !tags [player], !compare player1 player2, !top bedwars|skywars, !help'
async function executeCommand(parsed, sender, api, urchin) {
  if (parsed.command === 'help') return HELP
  if (parsed.command === 'unknown') return 'Unknown command. Use !help.'
  if (parsed.command === 'top') return 'Leaderboards are unavailable: the public API does not provide a guild chat leaderboard source.'
  if (parsed.command === 'tags') {
    if (!urchin) return 'Urchin tag lookup is not configured.'
    return urchin.formatTags(await urchin.getTags(parsed.args[0] || sender))
  }
  if (parsed.command === 'compare') {
    if (parsed.args.length !== 2) return 'Usage: !compare player1 player2'
    const [a, b] = await Promise.all(parsed.args.map(name => api.getPlayer(name)))
    return formatCompare(a, b)
  }
  const playerName = parsed.args[0] || sender
  const game = parsed.command === 'level' ? 'stats' : parsed.command
  return formatGame(await api.getPlayer(playerName), game)
}
module.exports = { parseCommand, Cooldowns, executeCommand, HELP }
