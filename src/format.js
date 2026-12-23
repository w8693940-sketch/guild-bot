function n(value) { return Number.isFinite(value) ? Math.floor(value).toLocaleString('en-US') : '—' }
function ratio(value) { return Number.isFinite(value) ? value.toFixed(2) : '—' }
function formatGame(player, game) {
  const name = player.username
  if (game === 'bedwars') {
    const s = player.bedwars
    return `BedWars ${name}: ★${n(s.level)} | FKDR ${ratio(s.fkdr)} | WLR ${ratio(s.winLoss)}`
  }
  if (game === 'skywars') {
    const s = player.skywars
    return `SkyWars ${name}: ★${n(s.level)} | WLR ${ratio(s.winLoss)} | K/D ${ratio(s.kd)}`
  }
  if (game === 'duels') {
    const s = player.duels
    return `Duels ${name}: WLR ${ratio(s.winLoss)} | K/D ${ratio(s.kd)}`
  }
  return `Stats ${name}: Network ★${n(player.networkLevel)} | BW ★${n(player.bedwars.level)} FKDR ${ratio(player.bedwars.fkdr)} WLR ${ratio(player.bedwars.winLoss)} | SW WLR ${ratio(player.skywars.winLoss)} | Duels WLR ${ratio(player.duels.winLoss)}`
}
function formatCompare(a, b) { return `${a.username}: BW FKDR ${ratio(a.bedwars.fkdr)}, SW wins ${n(a.skywars.wins)}, Duels wins ${n(a.duels.wins)} | ${b.username}: BW FKDR ${ratio(b.bedwars.fkdr)}, SW wins ${n(b.skywars.wins)}, Duels wins ${n(b.duels.wins)}` }
function discordEmbed(player, game) {
  const s = game === 'bedwars' ? player.bedwars : game === 'skywars' ? player.skywars : game === 'duels' ? player.duels : null
  const title = `${game === 'stats' ? 'Hypixel Overview' : game[0].toUpperCase() + game.slice(1)} — ${player.username}`
  const fields = game === 'bedwars' ? [['Level', n(s.level)], ['Wins / Losses', `${n(s.wins)} / ${n(s.losses)}`], ['W/L', ratio(s.winLoss)], ['Kills / Deaths', `${n(s.kills)} / ${n(s.deaths)}`], ['Final Kills / Deaths', `${n(s.finalKills)} / ${n(s.finalDeaths)}`], ['FKDR', ratio(s.fkdr)], ['Beds Broken / Lost', `${n(s.bedsBroken)} / ${n(s.bedsLost)}`]]
    : game === 'skywars' ? [['Level', n(s.level)], ['Wins / Losses', `${n(s.wins)} / ${n(s.losses)}`], ['W/L', ratio(s.winLoss)], ['Kills / Deaths', `${n(s.kills)} / ${n(s.deaths)}`], ['K/D', ratio(s.kd)], ['Souls', n(s.souls)]]
      : game === 'duels' ? [['Wins / Losses', `${n(s.wins)} / ${n(s.losses)}`], ['W/L', ratio(s.winLoss)], ['Kills / Deaths', `${n(s.kills)} / ${n(s.deaths)}`], ['K/D', ratio(s.kd)]]
        : [['Network Level', n(player.networkLevel)], ['BedWars Level', n(player.bedwars.level)], ['BedWars FKDR', ratio(player.bedwars.fkdr)], ['SkyWars Wins', n(player.skywars.wins)], ['Duels Wins', n(player.duels.wins)]]
  return { color: 0x55cc88, title, description: `**Rank:** ${player.rank} · **UUID:** ${player.uuid}`, fields: fields.map(([name, value]) => ({ name, value, inline: true })), footer: { text: 'Hypixel public API' } }
}
function cleanChat(text, max = 180) { return String(text).replace(/[§\x00-\x1f]/g, '').replace(/@/g, '＠').slice(0, max) }
function discordToMinecraft(username, content) { return cleanChat(`${username}: ${content}`, 180) }
function minecraftToDiscord(username, content) { return `🎮 ${cleanChat(username, 32)} (Minecraft): ${cleanChat(content, 150)}` }
module.exports = { formatGame, formatCompare, discordEmbed, discordToMinecraft, minecraftToDiscord, cleanChat }
