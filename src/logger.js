const levels = { error: 0, warn: 1, info: 2, debug: 3 }
const current = levels[process.env.LOG_LEVEL] ?? levels.info
function log(level, message, error) {
  if ((levels[level] ?? 2) > current) return
  const suffix = error ? ` ${error.message || error}` : ''
  console.log(`${new Date().toISOString()} ${level.toUpperCase()} ${message}${suffix}`)
}
module.exports = Object.fromEntries(Object.keys(levels).map(level => [level, (message, error) => log(level, message, error)]))
