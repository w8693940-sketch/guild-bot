require('dotenv').config()
const http = require('node:http')
const config = require('./config')
const logger = require('./logger')
const { openDatabase } = require('./db')
const { HypixelApi } = require('./hypixel')
const { UrchinApi } = require('./urchin')
const { MinecraftAdapter } = require('./minecraft')
const { createDiscord } = require('./discord')
const { Cooldowns, executeCommand } = require('./commands')
const { syncGuildMembers, updateOnlineState } = require('./notifications')

const db = openDatabase(config.databasePath)
const api = new HypixelApi({ apiKey: config.hypixelApiKey, db, cacheTtlMs: config.statsCacheTtlMs })
api.urchin = new UrchinApi({ apiKey: config.urchinApiKey })
api.guildId = config.guildId
const cooldowns = new Cooldowns(config.commandCooldownMs, { compare: config.compareCooldownMs, top: config.topCooldownMs })
let minecraft, discord
const startedAt = Date.now()
const status = () => ({ app: 'running', minecraft: minecraft?.connected ? 'connected' : config.minecraftEnabled ? 'disconnected' : 'disabled', discord: discord?.isReady() ? 'connected' : config.discordToken ? 'disconnected' : 'disabled', hypixelApi: api.lastStatus, uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000), memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024) })

if (config.minecraftEnabled && config.minecraftUsername) {
  minecraft = new MinecraftAdapter(config, {
    onGuildChat: message => discord?.bridgeGuildMessage(message),
    onOnline: async event => {
      if (!updateOnlineState(db, event.username, event.online)) return
      await new Promise(resolve => setTimeout(resolve, 1000))
      minecraft.sendGuild(config.messages[event.online ? 'onlineJoin' : 'onlineLeave'].replaceAll('{player}', event.username))
    },
    onCommand: async (parsed, sender) => {
      const check = cooldowns.check(sender, parsed.command)
      if (!check.allowed) return minecraft.sendGuild(`${sender}, please wait ${Math.ceil(check.remainingMs / 1000)}s before using another command.`)
      db.prepare('INSERT INTO command_usage(player, command, used_at) VALUES (?, ?, ?)').run(sender, parsed.command, Date.now())
      try { minecraft.sendGuild(await executeCommand(parsed, sender, api, api.urchin)) }
      catch (error) { logger.warn(`Command ${parsed.command} failed`, error); minecraft.sendGuild(error.message || 'Could not fetch stats right now.') }
    }
  })
  minecraft.start()
} else logger.info('Minecraft integration disabled or missing MINECRAFT_USERNAME')

discord = createDiscord(config, { api, minecraft: { sendGuild: message => minecraft?.sendGuild(message) }, status })
if (discord) discord.login(config.discordToken).catch(error => logger.error('Discord login failed', error))

const server = http.createServer((req, res) => {
  if (req.method !== 'GET' || req.url !== '/health') { res.writeHead(404); return res.end('not found') }
  res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(status()))
})
server.listen(config.port, () => logger.info(`Health endpoint listening on ${config.port}`))

let guildTimer
async function pollGuild() {
  if (!config.guildId || !config.hypixelApiKey) return
  try {
    const response = await api.getGuild()
    if (!response.guild) return
    const members = (response.guild.members || []).map(m => ({ uuid: m.uuid, username: m.uuid, joinedAt: m.joined }))
    const changes = syncGuildMembers(db, members)
    const seeded = db.prepare("SELECT value FROM settings WHERE key = 'guild_snapshot_seeded'").get()
    if (!seeded) {
      db.prepare("INSERT OR REPLACE INTO settings(key, value) VALUES ('guild_snapshot_seeded', '1')").run()
    } else {
      for (const [membersChanged, key] of [[changes.joined, 'guildJoin'], [changes.left, 'guildLeave']]) {
        for (const m of membersChanged) {
          try {
            const player = await api.getPlayer(m.uuid)
            minecraft?.sendGuild(config.messages[key].replaceAll('{player}', player.username))
          } catch (error) { logger.warn(`Could not resolve guild member ${m.uuid}`, error) }
        }
      }
    }
  } catch (error) { logger.warn('Guild membership poll failed', error) }
  guildTimer = setTimeout(pollGuild, config.guildPollIntervalMs)
  guildTimer.unref?.()
}
if (config.guildId) pollGuild()

async function shutdown(signal) {
  logger.info(`Received ${signal}; shutting down`)
  clearTimeout(guildTimer)
  server.close()
  minecraft?.stop()
  if (discord) await discord.destroy()
  db.close()
  process.exit(0)
}
process.once('SIGINT', () => shutdown('SIGINT'))
process.once('SIGTERM', () => shutdown('SIGTERM'))
