const mineflayer = require('mineflayer')
const fs = require('node:fs')
const { EventEmitter } = require('node:events')
const logger = require('./logger')
const { parseCommand } = require('./commands')
const { parseGuildChat, parseOnlineSystemMessage } = require('./notifications')
const { cleanChat } = require('./format')
const { readAuthSettings } = require('./minecraft-auth-cache')

class MinecraftAdapter extends EventEmitter {
  constructor(config, handlers) { super(); this.config = config; this.handlers = handlers; this.bot = null; this.connected = false; this.stopping = false; this.retry = 0; this.timer = null; this.lastBotMessages = new Set() }
  start() { this.stopping = false; this.connect() }
  connect() {
    if (this.stopping) return
    fs.mkdirSync(this.config.authCacheDir, { recursive: true })
    try {
      const authUsername = this.config.minecraftAuthUsername || this.config.minecraftUsername
      const importedAuth = readAuthSettings(this.config.authCacheDir, authUsername)
      const authTitle = this.config.minecraftAuthTitle || importedAuth?.authTitle
      const authFlow = this.config.minecraftAuthFlow || importedAuth?.flow
      const options = { host: this.config.minecraftHost, username: authUsername, auth: 'microsoft', profilesFolder: this.config.authCacheDir, version: this.config.minecraftVersion, onMsaCode: info => logger.info(`Microsoft sign-in: ${info.verification_uri} code ${info.user_code}`) }
      if (authTitle || authFlow) {
        options.authTitle = authTitle
        options.flow = authFlow || 'live'
        if (options.flow !== 'msal') options.deviceType = 'Nintendo'
      }
      this.bot = mineflayer.createBot(options)
    } catch (error) { return this.scheduleReconnect(error) }
    this.bot.once('login', () => { this.retry = 0; this.connected = true; logger.info('Minecraft authenticated and connected') })
    this.bot.on('messagestr', (message) => this.onMessage(message))
    this.bot.on('kicked', reason => logger.warn(`Minecraft kicked: ${String(reason).slice(0, 180)}`))
    this.bot.on('error', error => logger.warn('Minecraft connection error', error))
    this.bot.on('end', reason => { this.connected = false; logger.warn(`Minecraft disconnected${reason ? `: ${String(reason).slice(0, 120)}` : ''}`); this.scheduleReconnect() })
  }
  async onMessage(message) {
    const guild = parseGuildChat(message)
    if (guild) {
      if (guild.username.toLowerCase() === String(this.bot?.username || this.config.minecraftUsername).toLowerCase()) return
      this.handlers.onGuildChat?.(guild)
      const parsed = parseCommand(guild.message)
      if (parsed) await this.handlers.onCommand?.(parsed, guild.username)
      return
    }
    const online = parseOnlineSystemMessage(message)
    if (online && online.username.toLowerCase() !== String(this.bot?.username || this.config.minecraftUsername).toLowerCase()) this.handlers.onOnline?.(online)
    else if (/(?:joined|left|offline|online)/i.test(message)) logger.debug(`Unmatched Hypixel status-like message: ${cleanChat(message, 180)}`)
  }
  sendGuild(message) {
    if (!this.connected || !this.bot) return false
    const clean = cleanChat(message, 180)
    const line = `/gc ${clean}`
    this.lastBotMessages.add(clean)
    setTimeout(() => this.lastBotMessages.delete(clean), 15000).unref?.()
    this.bot.chat(line)
    return true
  }
  scheduleReconnect(error) {
    if (error) logger.warn('Minecraft connect failed', error)
    if (this.stopping || this.timer) return
    const delay = Math.min(30000, 3000 * (2 ** this.retry++))
    logger.info(`Minecraft reconnect scheduled in ${Math.round(delay / 1000)}s`)
    this.timer = setTimeout(() => { this.timer = null; this.connect() }, delay)
  }
  stop() { this.stopping = true; clearTimeout(this.timer); this.bot?.quit('Shutting down'); this.connected = false }
}

class MockMinecraftAdapter extends EventEmitter {
  constructor() { super(); this.connected = true; this.sent = [] }
  start() {} stop() { this.connected = false }
  sendGuild(message) { if (!this.connected) return false; this.sent.push(message); return true }
  emitGuild(username, message) { this.emit('guildChat', { username, message }) }
}
module.exports = { MinecraftAdapter, MockMinecraftAdapter }
