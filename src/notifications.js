function stripFormatting(text) { return String(text).replace(/§[0-9a-fk-or]/gi, '').replace(/\s+/g, ' ').trim() }
function parseGuildChat(text) {
  const clean = stripFormatting(text)
  const match = clean.match(/^Guild\s*>\s*(?:\[[^\]]+\]\s*)?([A-Za-z0-9_]{1,16})(?:\s*\[[^\]]+\])?:\s*(.*)$/)
  return match ? { username: match[1], message: match[2] } : null
}
function parseOnlineSystemMessage(text) {
  const clean = stripFormatting(text)
  const match = clean.match(/^(?:Guild|G)\s*>\s*(?:\[[^\]]+\]\s*)?([A-Za-z0-9_]{1,16}) (is now online|joined Hypixel|joined the server|joined|logged in|went offline|left Hypixel|left the server|left|logged out)[.!]?$/i)
  if (!match) return null
  return { username: match[1], online: /online|joined/i.test(match[2]) }
}
function detectGuildMembership(text) {
  const clean = stripFormatting(text)
  const match = clean.match(/^(?:Guild > )?(?:\[[^\]]+\] )?([A-Za-z0-9_]{1,16}) (?:joined|has joined) the guild\.?$/i)
  const leave = clean.match(/^(?:Guild > )?(?:\[[^\]]+\] )?([A-Za-z0-9_]{1,16}) (?:left|has left|was kicked from) the guild\.?$/i)
  if (match) return { username: match[1], joined: true }
  if (leave) return { username: leave[1], joined: false }
  return null
}
function transition(db, table, key, value, now = Date.now()) {
  const existing = db.prepare(`SELECT ${value ? 'online' : 'online'} FROM ${table} WHERE ${key} = ?`).get(value?.username)
  if (existing && Boolean(existing.online) === Boolean(value.online)) return false
  db.prepare(`INSERT OR REPLACE INTO ${table}(${key}, online, changed_at) VALUES (?, ?, ?)`).run(value.username, value.online ? 1 : 0, now)
  return true
}
function syncGuildMembers(db, members, now = Date.now()) {
  const previous = new Map(db.prepare('SELECT uuid, username, joined_at FROM guild_members').all().map(row => [row.uuid, row]))
  const current = new Map(members.map(m => [m.uuid.replaceAll('-', ''), m]))
  const joined = [], left = []
  for (const [uuid, member] of current) if (!previous.has(uuid)) joined.push(member)
  for (const [uuid, member] of previous) if (!current.has(uuid)) left.push(member)
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM guild_members').run()
    const insert = db.prepare('INSERT INTO guild_members(uuid, username, joined_at) VALUES (?, ?, ?)')
    for (const [uuid, member] of current) insert.run(uuid, member.username, member.joinedAt || now)
  })
  tx()
  return { joined, left }
}
function updateOnlineState(db, username, online, now = Date.now()) {
  const existing = db.prepare('SELECT online FROM online_state WHERE username = ? COLLATE NOCASE').get(username)
  if (existing && Boolean(existing.online) === Boolean(online)) return false
  db.prepare('INSERT OR REPLACE INTO online_state(username, online, changed_at) VALUES (?, ?, ?)').run(username, online ? 1 : 0, now)
  return true
}
module.exports = { parseGuildChat, parseOnlineSystemMessage, detectGuildMembership, syncGuildMembers, updateOnlineState }
