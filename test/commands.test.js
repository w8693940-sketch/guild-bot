const test = require('node:test')
const assert = require('node:assert/strict')
const { parseCommand, Cooldowns } = require('../src/commands')
const { normalizePlayer } = require('../src/hypixel')
const { formatGame, discordToMinecraft, minecraftToDiscord } = require('../src/format')
const { parseGuildChat, parseOnlineSystemMessage, detectGuildMembership, updateOnlineState, syncGuildMembers } = require('../src/notifications')
const { MockMinecraftAdapter, MinecraftAdapter } = require('../src/minecraft')
const { openDatabase } = require('../src/db')
const { extractAuthToken, writeAuthToken, exchangeLiveRefreshToken, readAuthTitle, readAuthSettings, buildMsalCache } = require('../src/minecraft-auth-cache')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

test('parses commands and aliases', () => {
  assert.deepEqual(parseCommand('!bw Ninja'), { command: 'bedwars', args: ['Ninja'] })
  assert.equal(parseCommand('hello'), null)
})
test('cooldowns are per player and command', () => {
  const c = new Cooldowns(5000)
  assert.equal(c.check('A', 'stats', 10000).allowed, true)
  assert.equal(c.check('A', 'stats', 12000).allowed, false)
  assert.equal(c.check('B', 'stats', 12000).allowed, true)
})
test('normalizes official raw statistics and formats compact responses', () => {
  const player = normalizePlayer({ uuid: 'abc', displayname: 'Ninja', packageRank: 'MVP_PLUS', networkExp: 100000, stats: { Bedwars: { Experience: 7000, wins_bedwars: 2, losses_bedwars: 1, final_kills_bedwars: 8, final_deaths_bedwars: 4, beds_broken_bedwars: 3 }, SkyWars: { wins: 9 }, Duels: { wins: 5 } } }, { uuid: 'abc', username: 'Ninja' })
  assert.equal(player.rank, 'MVP+')
  assert.equal(formatGame(player, 'bedwars'), 'BedWars Ninja: ★4 | FKDR 2.00 | WLR 2.00')
})
test('detects guild chat and only explicit system status', () => {
  assert.deepEqual(parseGuildChat('Guild > Ninja: hello'), { username: 'Ninja', message: 'hello' })
  assert.deepEqual(parseGuildChat('Guild > [MVP++] Ninja: hello'), { username: 'Ninja', message: 'hello' })
  assert.deepEqual(parseGuildChat('Guild > [VIP] MoeDreamz [C]: bye stridency'), { username: 'MoeDreamz', message: 'bye stridency' })
  for (const marker of ['I', 'R', 'GM', 'S', 'D']) assert.deepEqual(parseGuildChat(`Guild > [VIP] MoeDreamz [${marker}]: hello`), { username: 'MoeDreamz', message: 'hello' })
  assert.equal(parseGuildChat('G > Ninja: hello'), null)
  assert.equal(parseOnlineSystemMessage('Guild > Ninja: hi'), null)
  assert.deepEqual(parseOnlineSystemMessage('Guild > Ninja is now online!'), { username: 'Ninja', online: true })
  assert.deepEqual(detectGuildMembership('Guild > Ninja joined the guild.'), { username: 'Ninja', joined: true })
})
test('formats bridge messages safely and mock adapter captures output', () => {
  assert.match(discordToMinecraft('User', '@everyone hi'), /＠everyone/)
  assert.match(minecraftToDiscord('Ninja', 'hello'), /Ninja \(Minecraft\)/)
  const adapter = new MockMinecraftAdapter(); adapter.sendGuild('ok'); assert.deepEqual(adapter.sent, ['ok'])
})
test('minecraft bridge ignores its own echoed guild message', async () => {
  let bridged = 0
  const adapter = new MinecraftAdapter({ minecraftUsername: 'GuildBot' }, { onGuildChat: () => bridged++ })
  await adapter.onMessage('Guild > GuildBot: [Discord] Someone: hello')
  await adapter.onMessage('Guild > Ninja: hello')
  assert.equal(bridged, 1)
})
test('minecraft sends replies through /gc', () => {
  const adapter = new MinecraftAdapter({ minecraftUsername: 'GuildBot' }, {})
  adapter.connected = true
  adapter.bot = { chat: message => { adapter.lastChat = message } }
  assert.equal(adapter.sendGuild('BedWars Ninja: ★5 | FKDR 3.00 | WLR 2.00'), true)
  assert.equal(adapter.lastChat, '/gc BedWars Ninja: ★5 | FKDR 3.00 | WLR 2.00')
})
test('sqlite state suppresses duplicate presence and finds membership changes', () => {
  const db = openDatabase(':memory:')
  assert.equal(updateOnlineState(db, 'Ninja', true, 1), true)
  assert.equal(updateOnlineState(db, 'ninja', true, 2), false)
  assert.equal(updateOnlineState(db, 'Ninja', false, 3), true)
  assert.deepEqual(syncGuildMembers(db, [{ uuid: 'abc', username: 'Ninja' }], 10).joined.length, 1)
  assert.equal(syncGuildMembers(db, [{ uuid: 'abc', username: 'Ninja' }], 11).joined.length, 0)
  assert.equal(syncGuildMembers(db, [], 12).left.length, 1)
  db.close()
})
test('Hypixel player cache prevents repeated profile requests', async () => {
  const db = openDatabase(':memory:')
  let profileCalls = 0
  const fetchImpl = async url => {
    if (String(url).includes('api.mojang.com')) return { ok: true, status: 200, json: async () => ({ id: '0123456789abcdef0123456789abcdef', name: 'Ninja' }) }
    profileCalls++
    return { ok: true, status: 200, json: async () => ({ success: true, player: { uuid: '0123456789abcdef0123456789abcdef', displayname: 'Ninja', stats: {} } }) }
  }
  const { HypixelApi } = require('../src/hypixel')
  const api = new HypixelApi({ apiKey: 'test-key', db, fetchImpl })
  await api.getPlayer('Ninja'); await api.getPlayer('Ninja')
  assert.equal(profileCalls, 1)
  db.close()
})
test('token imports recognize launcher JSON and create Mineflayer cache entries', () => {
  const parsed = extractAuthToken(JSON.stringify({ accounts: [{ email: 'account@example.test', clientId: 'launcher-client', tokens: { refresh_token: 'fake-refresh-token-for-test-only' } }] }), 'account@example.test')
  assert.equal(parsed.token, 'fake-refresh-token-for-test-only')
  assert.equal(parsed.tokenType, 'refresh')
  assert.equal(parsed.authTitle, 'launcher-client')
  assert.equal(parsed.authFlow, null)
})
test('access-token-only exports import as temporary auth cache entries', () => {
  const parsed = extractAuthToken(JSON.stringify({ username: 'Ninja', client_id: 'launcher-client', expires_in: 3600, access_token: 'fake-access-token-for-test-only' }), 'Ninja')
  assert.equal(parsed.tokenType, 'access')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guild-access-test-'))
  try {
    const saved = writeAuthToken({ cacheDir: dir, username: 'Ninja', token: parsed.token, tokenType: parsed.tokenType, expiresInMs: parsed.expiresIn, authTitle: parsed.authTitle })
    const cache = JSON.parse(fs.readFileSync(saved.tokenPath, 'utf8'))
    assert.equal(cache.token.access_token, 'fake-access-token-for-test-only')
    assert.equal(cache.token.refresh_token, 'fake-access-token-for-test-only')
    assert.equal(cache.token.expires_in, 3600000)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})
test('live refresh-token import exchanges and stores rotated Microsoft credentials', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guild-live-refresh-test-'))
  let form
  try {
    const saved = await exchangeLiveRefreshToken({ cacheDir: dir, username: 'Ninja', refreshToken: 'fake-refresh-token', authTitle: 'minecraft-client', fetchImpl: async (url, options) => {
      assert.match(url, /login\.live\.com\/oauth20_token/)
      form = new URLSearchParams(options.body)
      return { ok: true, status: 200, json: async () => ({ access_token: 'new-access', refresh_token: 'rotated-refresh', expires_in: 3600, token_type: 'bearer' }) }
    } })
    const cache = JSON.parse(fs.readFileSync(saved.tokenPath, 'utf8'))
    assert.equal(form.get('client_id'), 'minecraft-client')
    assert.equal(form.get('scope'), 'service::user.auth.xboxlive.com::MBI_SSL')
    assert.equal(cache.token.refresh_token, 'rotated-refresh')
    assert.equal(cache.token.expires_in, 3600000)
    assert.deepEqual(readAuthSettings(dir, 'Ninja'), { authTitle: 'minecraft-client', flow: 'live' })
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})
test('msal-scoped exports select msal flow and produce the cache shape prismarine-auth reads', () => {
  const parsed = extractAuthToken(JSON.stringify({ client_id: 'launcher-client', scope: 'XboxLive.signin XboxLive.offline_access', refresh_token: 'fake-refresh-token-for-test-only' }))
  assert.equal(parsed.authFlow, 'msal')
  const cache = buildMsalCache({ token: 'fake-access-token', tokenType: 'access', authTitle: 'launcher-client', expiresInMs: 3600000 })
  assert.equal(Object.values(cache.AccessToken)[0].client_id, 'launcher-client')
  assert.equal(Object.values(cache.RefreshToken)[0].secret, 'fake-access-token')
})
