require('dotenv').config()
const config = require('./config')
const { registerCommands } = require('./discord')
registerCommands(config).then(() => console.log('slash commands registered')).catch(error => { console.error(error.message); process.exitCode = 1 })
