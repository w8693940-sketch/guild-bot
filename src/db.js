const fs = require('node:fs')
const path = require('node:path')
const Database = require('better-sqlite3')

function openDatabase(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const db = new Database(file)
  db.pragma('journal_mode = WAL')
  db.exec(`
    CREATE TABLE IF NOT EXISTS stats_cache (uuid TEXT PRIMARY KEY, username TEXT NOT NULL, payload TEXT NOT NULL, expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS command_usage (id INTEGER PRIMARY KEY, player TEXT NOT NULL, command TEXT NOT NULL, used_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS guild_members (uuid TEXT PRIMARY KEY, username TEXT NOT NULL, joined_at INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS online_state (username TEXT PRIMARY KEY, online INTEGER NOT NULL, changed_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `)
  return db
}

module.exports = { openDatabase }
