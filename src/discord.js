const { Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder, EmbedBuilder } = require('discord.js')
const logger = require('./logger')
const { discordEmbed, discordToMinecraft, minecraftToDiscord, cleanChat } = require('./format')

const commandDefinitions = [
  ['bedwars', 'Show BedWars stats', true], ['skywars', 'Show SkyWars stats', true], ['duels', 'Show Duels stats', true], ['stats', 'Show a player overview', true], ['level', 'Show network and BedWars levels', true],
  ['compare', 'Compare two players', false], ['top', 'Show a leaderboard', false], ['tags', 'Show Urchin player tags', true], ['help', 'Show command help', false], ['botstatus', 'Show service status', false]
]
function slashCommands() {
  return commandDefinitions.map(([name, description, player]) => {
    const c = new SlashCommandBuilder().setName(name).setDescription(description)
    if (player) c.addStringOption(o => o.setName('player').setDescription('Minecraft username').setRequired(true).setMaxLength(16))
    if (name === 'compare') c.addStringOption(o => o.setName('player1').setDescription('First username').setRequired(true).setMaxLength(16)).addStringOption(o => o.setName('player2').setDescription('Second username').setRequired(true).setMaxLength(16))
    if (name === 'top') c.addStringOption(o => o.setName('game').setDescription('Game').setRequired(true).addChoices({ name: 'BedWars', value: 'bedwars' }, { name: 'SkyWars', value: 'skywars' }))
    return c.toJSON()
  })
}
async function registerCommands(config) {
  if (!config.discordToken || !config.discordClientId || !config.discordGuildId) throw new Error('Set DISCORD_TOKEN, DISCORD_CLIENT_ID and DISCORD_GUILD_ID first')
  const rest = new REST({ version: '10' }).setToken(config.discordToken)
  await rest.put(Routes.applicationGuildCommands(config.discordClientId, config.discordGuildId), { body: slashCommands() })
}
function createDiscord(config, { api, minecraft, status }) {
  if (!config.discordToken) return null
  const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent] })
  client.once('clientReady', () => logger.info(`Discord connected as ${client.user.tag}`))
  client.on('error', error => logger.error('Discord client error', error))
  client.on('messageCreate', async message => {
    if (message.author.bot || message.channelId !== config.discordChannelId || !config.bridgeDiscordToMinecraft) return
    const text = cleanChat(message.content, 150)
    if (text) minecraft.sendGuild(discordToMinecraft(message.member?.displayName || message.author.username, text))
  })
  client.on('interactionCreate', async interaction => {
    if (!interaction.isChatInputCommand()) return
    await interaction.deferReply({ ephemeral: true })
    try {
      const name = interaction.commandName
      if (name === 'help') return interaction.editReply('Commands: /bedwars, /skywars, /duels, /stats, /level, /tags, /compare, /top, /botstatus')
      if (name === 'botstatus') {
        if (!interaction.memberPermissions?.has('Administrator')) return interaction.editReply('Administrator permission required.')
        const s = status()
        return interaction.editReply({ embeds: [new EmbedBuilder().setColor(0x55cc88).setTitle('Guild bot status').addFields(Object.entries(s).map(([k, v]) => ({ name: k, value: String(v), inline: true }))).setTimestamp()] })
      }
      if (name === 'top') return interaction.editReply('Leaderboards are not available through the official Hypixel public API.')
      if (name === 'tags') {
        if (!api.urchin) return interaction.editReply('Urchin tag lookup is not configured.')
        const player = interaction.options.getString('player')
        return interaction.editReply(api.urchin.formatTags(await api.urchin.getTags(player)))
      }
      if (name === 'compare') {
        const [a, b] = await Promise.all([api.getPlayer(interaction.options.getString('player1')), api.getPlayer(interaction.options.getString('player2'))])
        return interaction.editReply({ embeds: [new EmbedBuilder().setTitle('Player comparison').setColor(0x55cc88).setDescription(`${a.username}: BW FKDR ${a.bedwars.fkdr?.toFixed(2) ?? '—'}, SW wins ${a.skywars.wins}, Duels wins ${a.duels.wins}\n${b.username}: BW FKDR ${b.bedwars.fkdr?.toFixed(2) ?? '—'}, SW wins ${b.skywars.wins}, Duels wins ${b.duels.wins}`)] })
      }
      const game = name === 'level' ? 'stats' : name
      const player = await api.getPlayer(interaction.options.getString('player'))
      return interaction.editReply({ embeds: [new EmbedBuilder(discordEmbed(player, game))] })
    } catch (error) { return interaction.editReply(`Could not fetch stats: ${error.message}`) }
  })
  client.bridgeGuildMessage = async ({ username, message }) => {
    if (!config.bridgeMinecraftToDiscord || !config.discordChannelId) return
    const channel = await client.channels.fetch(config.discordChannelId).catch(() => null)
    if (channel?.isTextBased()) await channel.send({ content: minecraftToDiscord(username, message), allowedMentions: { parse: [] } }).catch(error => logger.warn('Discord bridge send failed', error))
  }
  return client
}
module.exports = { createDiscord, registerCommands, slashCommands }
