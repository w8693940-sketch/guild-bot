require('dotenv').config()
const fs = require('node:fs')
const path = require('node:path')
const readline = require('node:readline')
const config = require('./config')
const { writeAuthToken, exchangeMsalRefreshToken, exchangeLiveRefreshToken, extractAuthToken } = require('./minecraft-auth-cache')

function ask(question, defaultValue = '') {
  const suffix = defaultValue ? ` [${defaultValue}]` : ''
  const io = readline.createInterface({ input: process.stdin, output: process.stdout })
  return new Promise(resolve => io.question(`${question}${suffix}: `, answer => { io.close(); resolve(answer.trim() || defaultValue) }))
}

function askSecret(question) {
  if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== 'function') {
    throw new Error('Hidden token entry needs an interactive terminal. Use a launcher export file instead.')
  }
  process.stdout.write(`${question} (input hidden; * confirms typing): `)
  process.stdin.setRawMode(true)
  process.stdin.resume()
  process.stdin.setEncoding('utf8')
  return new Promise((resolve, reject) => {
    let value = ''
    const finish = (error) => {
      process.stdin.removeListener('data', onData)
      process.stdin.setRawMode(false)
      process.stdin.pause()
      process.stdout.write('\n')
      if (error) reject(error)
      else resolve(value)
    }
    const onData = chunk => {
      for (const char of chunk) {
        if (char === '\u0003') return finish(new Error('Import cancelled'))
        if (char === '\r' || char === '\n') return finish()
        if (char === '\u007f' || char === '\b') {
          if (value.length) { value = value.slice(0, -1); process.stdout.write('\b \b') }
        } else if (char >= ' ') {
          value += char
          process.stdout.write('*')
        }
      }
    }
    process.stdin.on('data', onData)
  })
}

async function main() {
  console.log('This stores a token in the local Mineflayer auth cache. It will not be printed or put in .env.')
  const cacheUsername = await ask('Cache username (must match MINECRAFT_AUTH_USERNAME)', config.minecraftAuthUsername || config.minecraftUsername)
  if (!cacheUsername) throw new Error('Enter a cache username')
  const exportPath = await ask('Path to a one-account launcher export (leave blank to paste a token securely)')
  const source = exportPath ? fs.readFileSync(path.resolve(exportPath), 'utf8') : await askSecret('Paste the token')
  const credential = extractAuthToken(source, cacheUsername)
  if (!credential.tokenType) {
    const type = (await ask('Token type: refresh or access', 'refresh')).toLowerCase()
    if (!['refresh', 'access'].includes(type)) throw new Error('Token type must be refresh or access')
    credential.tokenType = type
  }
  const authTitle = credential.authTitle || config.minecraftAuthTitle || await ask('OAuth client id that issued this token')
  if (!authTitle) throw new Error('No OAuth client id was supplied. Use the full launcher export if it contains client_id, find the issuing id in the launcher/mod config, or use device-code login.')
  const authFlow = credential.authFlow || config.minecraftAuthFlow || (await ask('Auth flow used by the exporter (live/msal)')).toLowerCase()
  if (!['msal', 'live'].includes(authFlow)) throw new Error('Auth flow must be msal or live')
  const saved = credential.tokenType === 'refresh'
    ? authFlow === 'msal'
      ? await exchangeMsalRefreshToken({ cacheDir: config.authCacheDir, username: cacheUsername, refreshToken: credential.token, authTitle })
      : await exchangeLiveRefreshToken({ cacheDir: config.authCacheDir, username: cacheUsername, refreshToken: credential.token, authTitle })
    : writeAuthToken({ cacheDir: config.authCacheDir, username: cacheUsername, token: credential.token, tokenType: credential.tokenType, expiresInMs: credential.expiresIn, authTitle, authFlow })
  console.log(`${credential.tokenType === 'refresh' ? 'Refresh' : 'Access'} token imported into ${saved.tokenPath}. The secret was not displayed.`)
  console.log(`Saved authentication flow: ${authFlow}.`)
  console.log(`Set MINECRAFT_AUTH_USERNAME=${cacheUsername} in .env (MINECRAFT_USERNAME should be the account's in-game name).`)
  console.log('Keep the auth directory private and persistent. This client must support the Xbox/Minecraft scopes used by Mineflayer.')
  if (credential.tokenType === 'access') console.log('Access tokens are temporary. After expiry, the bot will need Microsoft device-code login unless a refresh token is also available.')
}

main().catch(error => { console.error(error.message); process.exitCode = 1 })
