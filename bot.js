const { 
  Client, GatewayIntentBits, Partials, Events, 
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, PermissionFlagsBits, EmbedBuilder, MessageFlags,
  REST, Routes, ActivityType
} = require('discord.js');
const express = require('express');
const path = require('path');
const http = require('http');
const { WebSocketServer } = require('ws');
const fs = require('fs');
const config = require('./config.json');
const { Buffer } = require('buffer');

let client = null;
let botRunning = false;
const logBuffer = [];
const MAX_LOGS = 100;

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });

const commands = [];
const serverStatsEmbedFile = path.join(__dirname, 'server-stats-embed.json');
const messageCountsFile = path.join(__dirname, 'message-counts.json');
const ticketClaimsFile = path.join(__dirname, 'ticket-claims.json');

let messageCounts = {};
let unsavedMessageCount = 0;
let ticketClaims = {
    claimedTickets: {}, // { "channelId": "staffId" }
    staffStats: {}, // { "staffId": count }
    logMessageId: null
};

let fivemStatus = {
  online: false,
  onlinePlayers: 0,
  peakPlayers: 0,
  maxPlayers: 100 
};
let lastResetDate = new Date().getDate();
const statusEmbedFile = path.join(__dirname, 'status-embed.json');

function addLog(line) {
  const formattedLine = `[${new Date().toLocaleTimeString('ro-RO')}] ${line}`;
  if (logBuffer.length >= MAX_LOGS) logBuffer.shift();
  logBuffer.push(formattedLine);
  console.log(line);

  wss.clients.forEach(client => {
    if (client.readyState === 1) {
      client.send(JSON.stringify({ type: 'log', data: formattedLine }));
    }
  });
}

function loadData(filePath, defaultData) {
    try {
        if (fs.existsSync(filePath)) {
            const data = fs.readFileSync(filePath, 'utf8');
            return JSON.parse(data);
        }
    } catch (err) {
        addLog(`Eroare la incarcarea fisierului ${path.basename(filePath)}: ${err.message}`);
    }
    return defaultData;
}

function saveData(filePath, data) {
    try {
        fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
    } catch (err)
 {
        addLog(`Eroare la salvarea fisierului ${path.basename(filePath)}: ${err.message}`);
    }
}

function parseDuration(durationStr) {
    if (typeof durationStr !== 'string') return null;
    const match = durationStr.match(/^(\d+)([smhd])$/);
    if (!match) return null;

    const amount = parseInt(match[1]);
    const unit = match[2];

    switch (unit) {
        case 's': return amount * 1000;
        case 'm': return amount * 60 * 1000;
        case 'h': return amount * 60 * 60 * 1000;
        case 'd': return amount * 24 * 60 * 60 * 1000;
        default: return null;
    }
}

wss.on('connection', ws => {
  ws.send(JSON.stringify({ type: 'history', data: logBuffer }));
});

async function fetchFiveMStatus() {
  if (!config.fivemServerIp) return;
  const [host, port] = config.fivemServerIp.split(':');
  
  const currentDate = new Date().getDate();
  if (currentDate !== lastResetDate) {
    fivemStatus.peakPlayers = 0;
    lastResetDate = currentDate;
    addLog("S-a resetat numarul maxim de jucatori pentru o noua zi.");
  }

  try {
    const req = http.get(`http://${host}:${port}/players.json`, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        try {
          const players = JSON.parse(data);
          fivemStatus.online = true;
          fivemStatus.onlinePlayers = players.length;
          if (players.length > fivemStatus.peakPlayers) {
            fivemStatus.peakPlayers = players.length;
          }
        } catch (e) {
          fivemStatus.online = false;
          fivemStatus.onlinePlayers = 0;
        }
        if (client && client.user) {
            const statusText = fivemStatus.online ? `${fivemStatus.onlinePlayers}/${fivemStatus.maxPlayers} Players` : 'Server Offline';
            client.user.setPresence({
                activities: [{ name: statusText, type: ActivityType.Watching }],
                status: fivemStatus.online ? 'online' : 'dnd',
            });
        }
      });
    });
    req.on('error', (err) => {
      fivemStatus.online = false;
      fivemStatus.onlinePlayers = 0;
      if (client && client.user) {
        client.user.setPresence({
            activities: [{ name: 'Server Offline', type: ActivityType.Watching }],
            status: 'dnd',
        });
      }
    });
    req.end();
  } catch (err) {
      fivemStatus.online = false;
      fivemStatus.onlinePlayers = 0;
  }
}

async function updateStatusEmbed() {
    try {
        const data = fs.readFileSync(statusEmbedFile, 'utf8');
        const embedInfo = JSON.parse(data);
        if (!embedInfo.channelId || !embedInfo.messageId || !client) return;
        const channel = await client.channels.fetch(embedInfo.channelId);
        const message = await channel.messages.fetch(embedInfo.messageId);
        if (!message) return;

        const statusText = fivemStatus.online ? "Online" : "Offline";
        const statusColor = fivemStatus.online ? "#2ECC71" : "#E74C3C";

        const statusEmbed = new EmbedBuilder()
            .setColor(statusColor)
            .setTitle('Madness RolePlay | Server Status')
            .setThumbnail('https://cdn.discordapp.com/attachments/1396557160003014737/1401375428727279626/madness_antrenament_.gif?ex=68900c12&is=688eba92&hm=77883886de67997310280cfe0c3c59ac665acfed4fac36b62517383f95dada19&') 
            .addFields(
                { name: '📋 Server Name:', value: 'Madness RolePlay', inline: false },
                { name: '💻 Server IP:', value: 'cfx.re/19ecka2', inline: false },
                { name: '🟢 Server Status', value: statusText, inline: true },
                { name: '👥 Online Players', value: `${fivemStatus.onlinePlayers}/${fivemStatus.maxPlayers}`, inline: true },
                { name: '📈 Peak Players', value: `${fivemStatus.peakPlayers}`, inline: true }
            )
            .setFooter({ text: `Madness RolePlay` })
            .setTimestamp();

        await message.edit({ embeds: [statusEmbed] });
    } catch (err) {
        if (err.code !== 'ENOENT') {}
    }
}

async function updateServerStatsEmbed() {
    try {
        const data = fs.readFileSync(serverStatsEmbedFile, 'utf8');
        const embedInfo = JSON.parse(data);
        if (!embedInfo.channelId || !embedInfo.messageId || !client) return;
        
        const guild = await client.guilds.fetch(config.guildId);
        await guild.members.fetch({ force: true });

        const totalMembers = guild.memberCount;
        const botCount = guild.members.cache.filter(member => member.user.bot).size;
        const onlineMembers = guild.members.cache.filter(member => 
            !member.user.bot && 
            (member.presence?.status === 'online' || member.presence?.status === 'dnd' || member.presence?.status === 'idle')
        ).size;
        const offlineMembers = totalMembers - onlineMembers - botCount;

        const channel = await client.channels.fetch(embedInfo.channelId);
        const message = await channel.messages.fetch(embedInfo.messageId);

        const statsEmbed = new EmbedBuilder()
            .setColor("#7700ff")
            .setTitle('Madness RolePlay | Statistici Discord')
            .addFields(
                { name: '📋 Server Name:', value: 'Madness RolePlay', inline: false },
                { name: '💻 Server Discord:', value: 'discord.gg/madnessro', inline: false },
                { name: '👥 Membrii Totali:', value: `\`${totalMembers}\``, inline: false },
                { name: '🙆‍♂️ Membrii Online:', value: `\`${onlineMembers}\``, inline: false },
                { name: '🙅‍♂️ Membrii Offline:', value: `\`${offlineMembers}\``, inline: false },
                { name: '🤖 Boti:', value: `\`${botCount}\``, inline: false }
            )
            .setTimestamp()
            .setFooter({ text: 'Madness RolePlay' });
        
        await message.edit({ embeds: [statsEmbed] });
    } catch (err) {
        if (err.code !== 'ENOENT') {}
    }
}

async function updateClaimLog() {
    if (!config.ticketLogChannelId || !client) return;
    try {
        const logChannel = await client.channels.fetch(config.ticketLogChannelId);
        if (!logChannel) return;

        const sortedStaff = Object.entries(ticketClaims.staffStats)
            .sort(([, a], [, b]) => b - a);

        let description = "Nu sunt tichete preluate.";
        if (sortedStaff.length > 0) {
            const topStaff = await Promise.all(sortedStaff.map(async ([staffId, count], index) => {
                try {
                    const user = await client.users.fetch(staffId);
                    return `${index + 1}. **${user.tag}** - ${count} Claimed Tickets`;
                } catch {
                    return `${index + 1}. **Utilizator Necunoscut** (${staffId}) - ${count} Claimed Tickets`;
                }
            }));
            description = topStaff.join('\n');
        }

        const embed = new EmbedBuilder()
            .setColor("#FFD700")
            .setTitle("TICKETE DISCORD - STAFF MEMBERS")
            .setDescription(description)
            .setTimestamp()
            .setFooter({ text: "Evidenta Tickete Discord" });

        let logMessage;
        if (ticketClaims.logMessageId) {
            try {
                logMessage = await logChannel.messages.fetch(ticketClaims.logMessageId);
                await logMessage.edit({ embeds: [embed] });
            } catch {
                logMessage = null; 
            }
        }
        
        if (!logMessage) {
            const newMessage = await logChannel.send({ embeds: [embed] });
            ticketClaims.logMessageId = newMessage.id;
            saveData(ticketClaimsFile, ticketClaims);
        }
    } catch (err) {
        addLog(`Eroare la actualizarea log-ului de tichete: ${err.message}`);
    }
}

async function closeTicket(channel, closedBy) {
    if (!channel) return;

    // AICI ESTE MODIFICAREA PRINCIPALA
    const claimantId = ticketClaims.claimedTickets[channel.id];
    if (claimantId) {
        // Incrementam statistica persoanei care a avut claim-ul
        ticketClaims.staffStats[claimantId] = (ticketClaims.staffStats[claimantId] || 0) + 1;
        // Stergem ticketul din lista celor cu claim activ
        delete ticketClaims.claimedTickets[channel.id];
        // Salvam datele si actualizam log-ul
        saveData(ticketClaimsFile, ticketClaims);
        await updateClaimLog();
        addLog(`Ticketul #${channel.name} a fost inchis. Statistica adaugata lui ${claimantId}.`);
    }
    
    const guild = channel.guild;
    const ticketCreatorId = channel.topic;
    const messages = await channel.messages.fetch({ limit: 100 });
    const transcript = messages.reverse()
      .map(m => {
          const attachments = m.attachments.map(att => att.url).join(' ');
          return `[${new Date(m.createdTimestamp).toLocaleString('ro-RO')}] ${m.author.tag}: ${m.content} ${attachments}`;
      })
      .join('\n');
    const transcriptBuffer = Buffer.from(transcript || "Nu s-au gasit mesaje in acest ticket.", 'utf-8');
    try {
      const ticketCreator = await client.users.fetch(ticketCreatorId);
      await ticketCreator.send({
        content: `Ticketul tau tocmai ce a fost inchis. Ti-a fost trimis transcriptul acestuia: \`#${channel.name}\``,
        files: [{ attachment: transcriptBuffer, name: `transcript-${channel.name}.txt` }]
      });
    } catch (err) {
      addLog(`Nu s-a putut trimite DM lui ${ticketCreatorId}: ${err.message}`);
    }
    try {
      const transcriptChannelId = config.transcriptChannelId;
      if (transcriptChannelId) {
        const transcriptChannel = await guild.channels.fetch(transcriptChannelId);
        if (transcriptChannel && transcriptChannel.isTextBased()) {
          const ticketCreator = await client.users.fetch(ticketCreatorId);
          const archiveEmbed = new EmbedBuilder()
              .setColor('#ffae42')
              .setTitle(`Ticket Inchis: #${channel.name}`)
              .addFields(
                  { name: 'Creat de catre', value: `${ticketCreator.tag} (${ticketCreator.id})`},
                  { name: 'Inchis de catre', value: `${closedBy.tag} (${closedBy.id})` },
                  { name: 'Preluat de catre', value: claimantId ? `<@${claimantId}>` : 'Nimeni' }
              )
              .setTimestamp();
          await transcriptChannel.send({
              embeds: [archiveEmbed],
              files: [{ attachment: transcriptBuffer, name: `transcript-${channel.name}.txt` }]
          });
        }
      }
    } catch (err) {
      addLog(`Eroare la trimiterea transcriptului pe canalul de transcripts: ${err.message}`);
    }
    addLog(`Ticketul #${channel.name} a fost inchis de catre ${closedBy.tag}.`);
    channel.delete().catch(err => addLog(`Eroare la stergerea canalului: ${err.message}`));
}

async function checkAllMemberStatuses() {
    if (!client || !config.guildId || !config.roleId) return;
    try {
        const guild = await client.guilds.fetch(config.guildId);
        const role = await guild.roles.fetch(config.roleId);
        if (!role) {
            addLog("Eroare: Rolul de supporter nu a fost gasit la verificare.");
            return;
        }

        addLog("Incepe verificarea statusurilor pentru toti membrii serverului...");
        const members = await guild.members.fetch();

        for (const member of members.values()) {
            if (member.user.bot) continue;

            const hasRole = member.roles.cache.has(config.roleId);
            const presence = member.presence;
            
            if (presence && presence.status !== 'offline') {
                const hasInvite = presence.activities.some(activity => 
                    activity.state && activity.state.includes("discord.gg/madnessro")
                );

                if (hasInvite && !hasRole) {
                    try {
                        await member.roles.add(config.roleId);
                        addLog(`Rol adaugat lui ${member.user.tag} in timpul verificarii la pornire.`);
                    } catch (err) {
                        addLog(`Eroare la adaugarea rolului pentru ${member.user.tag} (verificare pornire): ${err.message}`);
                    }
                } 
                else if (!hasInvite && hasRole) {
                    try {
                        await member.roles.remove(config.roleId);
                        addLog(`Rol eliminat de la ${member.user.tag} in timpul verificarii la pornire.`);
                    } catch (err) {
                        addLog(`Eroare la eliminarea rolului pentru ${member.user.tag} (verificare pornire): ${err.message}`);
                    }
                }
            }
        }
        addLog("Verificarea statusurilor la pornire a fost finalizata.");
    } catch (err) {
        addLog(`Eroare majora in timpul verificarii rolurilor la pornire: ${err.message}`);
    }
}


function createClient() {
  const c = new Client({
    intents: [
      GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildPresences,
      GatewayIntentBits.GuildMessages, GatewayIntentBits.DirectMessages, GatewayIntentBits.MessageContent,
    ],
    partials: [Partials.Channel]
  });

  c.once(Events.ClientReady, async (readyClient) => {
    addLog(`Botul s-a conectat ca ${c.user.tag}`);
    c.user.setPresence({
        activities: [{ name: `Loading status...`, type: ActivityType.Watching }],
        status: 'online',
    });

    messageCounts = loadData(messageCountsFile, {});
    ticketClaims = loadData(ticketClaimsFile, { claimedTickets: {}, staffStats: {}, logMessageId: null });
    
    setTimeout(checkAllMemberStatuses, 10000); 
    setTimeout(updateClaimLog, 12000);

    const rest = new REST({ version: '10' }).setToken(config.token);
    try {
        addLog('A inceput reinnoirea comenzilor slash (/).');
        await rest.put(
            Routes.applicationGuildCommands(readyClient.user.id, config.guildId),
            { body: commands },
        );
        addLog('Comenzile slash (/) au fost reinnoite cu succes.');
    } catch (error) {
        addLog(`Eroare la reinnoirea comenzilor: ${error}`);
    }
  });

  c.on(Events.PresenceUpdate, async (oldPresence, newPresence) => {
    if (!newPresence || !newPresence.member || newPresence.member.user.bot) return;

    const member = newPresence.member;
    const hasInvite = newPresence.activities.some(activity => 
        activity.state && activity.state.includes("discord.gg/madnessro")
    );
    const hasRole = member.roles.cache.has(config.roleId);
    if (hasInvite) {
        if (!hasRole) {
            try {
                await member.roles.add(config.roleId);
                addLog(`Rolul de Supporter i-a fost adaugat lui ${member.user.tag}.`);
                await member.send('✅ Ti-a fost atribuit gradul de Supporter pentru ca ti-ai adaugat statusul serverului!').catch(() => {});
            } catch (err) {
                addLog(`Eroare la adaugarea rolului pentru ${member.user.tag}: ${err.message}`);
            }
        }
    } 
    else {
        if (hasRole && newPresence.status !== 'offline') {
            try {
                await member.roles.remove(config.roleId);
                addLog(`Rolul de Supporter i-a fost eliminat lui ${member.user.tag}.`);
                await member.send('❌ Ti-a fost scos gradul de Supporter pentru ca ti-ai scos statusul serverului!').catch(() => {});
            } catch (err) {
                addLog(`Eroare la eliminarea rolului pentru ${member.user.tag}: ${err.message}`);
            }
        }
    }
  });

  c.on(Events.MessageCreate, async message => {
    if (message.author.bot) return;

    const userId = message.author.id;
    messageCounts[userId] = (messageCounts[userId] || 0) + 1;
    unsavedMessageCount++;
    if (unsavedMessageCount >= 50) {
        saveData(messageCountsFile, messageCounts);
        unsavedMessageCount = 0;
    }

    if (message.content.toLowerCase() === '!setup-server-discord-info') {
        if (!message.member.permissions.has(PermissionFlagsBits.Administrator)) {
            return message.reply({ content: 'Nu ai permisiunea necesara.', flags: MessageFlags.Ephemeral });
        }
        const initialEmbed = new EmbedBuilder().setDescription("Se configureaza panoul de statistici...");
        const statsMessage = await message.channel.send({ embeds: [initialEmbed] });
        const embedInfo = { channelId: message.channel.id, messageId: statsMessage.id };
        fs.writeFileSync(serverStatsEmbedFile, JSON.stringify(embedInfo, null, 2));
        addLog(`Embed-ul de statistici Discord a fost setat in canalul #${message.channel.name}`);
        await updateServerStatsEmbed();
    }
    
    if (message.content.toLowerCase() === '!setup-tickets-1o2pehdmsnabbsjjwoo') {
      if (!message.member.permissions.has(PermissionFlagsBits.Administrator)) {
        return message.reply({ content: 'Nu ai permisiunea necesara.', flags: MessageFlags.Ephemeral });
      }
      const supportButton = new ButtonBuilder().setCustomId('create_ticket_support').setLabel('Support').setStyle(ButtonStyle.Primary).setEmoji('🎟️');
      const complaintButton = new ButtonBuilder().setCustomId('create_ticket_reclamatie').setLabel('Reclamatie').setStyle(ButtonStyle.Danger).setEmoji('⛔');
      const donationButton = new ButtonBuilder().setCustomId('create_ticket_donatie').setLabel('Donatie').setStyle(ButtonStyle.Success).setEmoji('💵');
      const row = new ActionRowBuilder().addComponents(supportButton, complaintButton, donationButton);
      const embed = new EmbedBuilder().setColor('#7700ff').setTitle('Ticket System - Madness RolePlay').setDescription('Alege ce fel de ticket doresti sa deschizi si apasa pe butonul respectiv.').setFooter({ text: 'Madness Tickets', iconURL: c.user.displayAvatarURL() });
      await message.channel.send({ embeds: [embed], components: [row] });
    }

    if (message.content.toLowerCase() === '!setup-server-status') {
        if (!message.member.permissions.has(PermissionFlagsBits.Administrator)) {
            return message.reply({ content: 'Nu ai permisiunea necesara.', flags: MessageFlags.Ephemeral });
        }

        const initialEmbed = new EmbedBuilder().setDescription("Se incarca statusul serverului...");
        const statusMessage = await message.channel.send({ embeds: [initialEmbed] });

        const embedInfo = {
            channelId: message.channel.id,
            messageId: statusMessage.id
        };

        fs.writeFileSync(statusEmbedFile, JSON.stringify(embedInfo, null, 2));
        addLog(`Embed-ul de status a fost setat in canalul #${message.channel.name}`);
        await updateStatusEmbed();
    }
  });
  
  c.on(Events.InteractionCreate, async interaction => {
    if (interaction.isChatInputCommand()) {
        const { commandName, guild, member, channel } = interaction;
        
        const allStaffRoles = [
            ...(config.supportRoleIds || []),
            ...(config.reclamatieRoleIds || []),
            config.donatieRoleId
        ].filter(Boolean);
        
        const isStaff = member.roles.cache.some(role => allStaffRoles.includes(role.id)) || member.permissions.has(PermissionFlagsBits.Administrator);
        const isTicketChannel = channel.parentId === config.ticketCategoryId;

        if (commandName === 'claim') {
            if (!isTicketChannel) return interaction.reply({ content: 'Această comandă poate fi folosită doar într-un ticket.', ephemeral: true });
            if (!isStaff) return interaction.reply({ content: 'Nu ai permisiunea de a prelua acest ticket.', ephemeral: true });

            if (ticketClaims.claimedTickets[channel.id]) {
                const claimantId = ticketClaims.claimedTickets[channel.id];
                return interaction.reply({ content: `Acest ticket este deja preluat de <@${claimantId}>.`, ephemeral: true });
            }

            ticketClaims.claimedTickets[channel.id] = member.id;
            saveData(ticketClaimsFile, ticketClaims);

            const claimEmbed = new EmbedBuilder()
                .setColor("Green")
                .setDescription(`✅ Ticket preluat de ${member}.`);
            await channel.send({ embeds: [claimEmbed] });
            return interaction.reply({ content: 'Ai preluat acest ticket cu succes!', ephemeral: true });
        }

        if (commandName === 'unclaim') {
            if (!isTicketChannel) return interaction.reply({ content: 'Această comandă poate fi folosită doar într-un ticket.', ephemeral: true });
            
            const claimantId = ticketClaims.claimedTickets[channel.id];
            if (!claimantId) return interaction.reply({ content: 'Acest ticket nu este preluat de nimeni.', ephemeral: true });
            if (claimantId !== member.id && !member.permissions.has(PermissionFlagsBits.Administrator)) {
                return interaction.reply({ content: `Doar <@${claimantId}> sau un administrator poate renunța la acest ticket.`, ephemeral: true });
            }

            delete ticketClaims.claimedTickets[channel.id];
            saveData(ticketClaimsFile, ticketClaims);
            
            const unclaimEmbed = new EmbedBuilder()
                .setColor("Orange")
                .setDescription(`🔓 ${member} a renunțat la ticket. Acesta este acum disponibil.`);
            await channel.send({ embeds: [unclaimEmbed] });
            return interaction.reply({ content: 'Ai renunțat la ticket.', ephemeral: true });
        }

        if (commandName === 'addticket' || commandName === 'removeticket') {
            if (!isTicketChannel) return interaction.reply({ content: 'Această comandă poate fi folosită doar într-un ticket.', ephemeral: true });
            if (!isStaff) return interaction.reply({ content: 'Nu ai permisiunea de a folosi această comandă.', ephemeral: true });

            const targetUser = interaction.options.getMember('utilizator');
            if (!targetUser) return interaction.reply({ content: 'Utilizatorul specificat nu a fost găsit.', ephemeral: true });

            const isTargetStaff = targetUser.roles.cache.some(role => allStaffRoles.includes(role.id)) || targetUser.permissions.has(PermissionFlagsBits.Administrator);
            if (isTargetStaff) return interaction.reply({ content: 'Nu poți folosi această comandă pe un membru staff.', ephemeral: true });

            if (commandName === 'addticket') {
                await channel.permissionOverwrites.edit(targetUser.id, { ViewChannel: true, SendMessages: true });
                return interaction.reply({ content: `${targetUser} a fost adăugat în ticket.`, ephemeral: true });
            }

            if (commandName === 'removeticket') {
                await channel.permissionOverwrites.delete(targetUser.id);
                return interaction.reply({ content: `${targetUser} a fost scos din ticket.`, ephemeral: true });
            }
        }

        if (commandName === 'userinfo') {
            const user = interaction.options.getUser('utilizator');
            const member = await interaction.guild.members.fetch(user.id);

            const embed = new EmbedBuilder()
                .setColor(member.displayHexColor || '#0099ff')
                .setTitle(`Informatii despre ${user.username}`)
                .setThumbnail(user.displayAvatarURL({ dynamic: true, size: 256 }))
                .addFields(
                    { name: '👤 Utilizator', value: `\`${user.tag}\` (${user.id})` },
                    { name: '📅 Cont Creat La', value: `<t:${Math.floor(user.createdAt / 1000)}:F>` },
                    { name: '👋 S-a alaturat la', value: `<t:${Math.floor(member.joinedAt / 1000)}:F>` },
                    { name: '🎭 Roluri', value: member.roles.cache.map(r => r.toString()).join(' ') || 'Niciun rol' }
                )
                .setTimestamp();
            
            await interaction.reply({ embeds: [embed] });
        }

        if (commandName === 'topmembers') {
            const sortedUsers = Object.entries(messageCounts)
                .sort(([, a], [, b]) => b - a)
                .slice(0, 10);

            if (sortedUsers.length === 0) {
                return interaction.reply({ content: 'Nu exista inca date despre activitate.', ephemeral: true });
            }

            const description = await Promise.all(sortedUsers.map(async ([userId, count], index) => {
                try {
                    const user = await client.users.fetch(userId);
                    return `**${index + 1}.** ${user.tag} - \`${count}\` mesaje`;
                } catch {
                    return `**${index + 1}.** Utilizator Necunoscut (${userId}) - \`${count}\` mesaje`;
                }
            }));

            const embed = new EmbedBuilder()
                .setColor('#FFD700')
                .setTitle('🏆 Top 10 cei mai activi membri')
                .setDescription(description.join('\n'))
                .setTimestamp();
            
            await interaction.reply({ embeds: [embed] });
        }

        if (commandName === 'anno') {
            const announcementRole = '1396557159541506285';
            if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator) && !interaction.member.roles.cache.has(announcementRole)) {
                return interaction.reply({ content: 'Nu ai permisiunea necesara pentru a folosi aceasta comanda.', ephemeral: true });
            }

            const message = interaction.options.getString('mesaj');
            await interaction.channel.send(message);
            await interaction.reply({ content: 'Anuntul a fost trimis cu succes.', ephemeral: true });
        }
        
        if (commandName === 'giveaway') {
            const requiredRole = '1396557159541506285';
            if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator) && !interaction.member.roles.cache.has(requiredRole)) {
                return interaction.reply({ content: 'Nu ai permisiunea necesara pentru a folosi aceasta comanda.', ephemeral: true });
            }

            const durationStr = interaction.options.getString('durata');
            const winnerCount = interaction.options.getInteger('castigatori');
            const prize = interaction.options.getString('premiu');
            const durationMs = parseDuration(durationStr);

            if (!durationMs) {
                return interaction.reply({ content: 'Formatul duratei este invalid. Foloseste `s` pentru secunde, `m` pentru minute, `h` pentru ore, `d` pentru zile (ex: 10m, 1h, 2d).', ephemeral: true });
            }

            const endTime = Date.now() + durationMs;

            const giveawayEmbed = new EmbedBuilder()
                .setTitle(`🎉 GIVEAWAY: ${prize} 🎉`)
                .setDescription(`Reactioneaza cu 🎉 pentru a participa!\nSe incheie: <t:${Math.floor(endTime / 1000)}:R>\nGazduit de: ${interaction.user}`)
                .setColor('Gold')
                .setFooter({ text: `${winnerCount} Castigator(i)` })
                .setTimestamp(endTime);

            const giveawayMessage = await interaction.channel.send({ embeds: [giveawayEmbed] });
            giveawayMessage.react('🎉');

            await interaction.reply({ content: 'Giveaway-ul a fost creat cu succes!', ephemeral: true });

            setTimeout(async () => {
                const message = await interaction.channel.messages.fetch(giveawayMessage.id).catch(() => null);
                if (!message) return;

                const reaction = message.reactions.cache.get('🎉');
                const users = await reaction.users.fetch();
                const participants = users.filter(user => !user.bot).map(user => user.id);

                if (participants.length === 0) {
                    const endedEmbed = new EmbedBuilder(giveawayEmbed.data)
                        .setDescription(`Giveaway-ul s-a incheiat.\nNu a participat nimeni.`)
                        .setColor('Red');
                    return message.edit({ embeds: [endedEmbed], components: [] });
                }

                const winners = [];
                for (let i = 0; i < winnerCount && participants.length > 0; i++) {
                    const winnerIndex = Math.floor(Math.random() * participants.length);
                    winners.push(participants.splice(winnerIndex, 1)[0]);
                }

                const winnerTags = winners.map(id => `<@${id}>`).join(', ');

                const endedEmbed = new EmbedBuilder(giveawayEmbed.data)
                    .setDescription(`Giveaway-ul s-a incheiat!\nCastigator: ${winnerTags}`)
                    .setColor('Green');
                
                await message.edit({ embeds: [endedEmbed], components: [] });
                await interaction.channel.send(`🎉 Felicitari! ${winnerTags} a castigat **${prize}**! 🎉`);

            }, durationMs);
        }
        
        if (commandName === 'suggest') {
            const allowedChannelId = '1396557160003014738';
            const suggestionsChannelId = '1396557160003014744';

            if (interaction.channel.id !== allowedChannelId) {
                return interaction.reply({ 
                    content: `Aceasta comanda poate fi folosita doar în canalul <#${allowedChannelId}>.`, 
                    ephemeral: true 
                });
            }

            const suggestionText = interaction.options.getString('sugestie');
            const suggestionsChannel = await client.channels.fetch(suggestionsChannelId);

            if (!suggestionsChannel) {
                addLog(`Eroare: Canalul de sugestii cu ID-ul ${suggestionsChannelId} nu a fost gasit.`);
                return interaction.reply({ content: 'A aparut o eroare interna. Te rugam sa contactezi un administrator.', ephemeral: true });
            }

            const suggestionEmbed = new EmbedBuilder()
                .setColor('#0099ff')
                .setTitle('💡 Sugestie Noua')
                .setAuthor({ name: interaction.user.tag, iconURL: interaction.user.displayAvatarURL({ dynamic: true }) })
                .setDescription(suggestionText)
                .setTimestamp()
                .setFooter({ text: 'Voteaza sugestia folosind reactiile de mai jos.' });

            try {
                const suggestionMessage = await suggestionsChannel.send({ embeds: [suggestionEmbed] });
                await suggestionMessage.react('✅');
                await suggestionMessage.react('❌');

                await interaction.reply({ content: '✅ Sugestia ta a fost trimisa cu succes!', ephemeral: true });
            } catch (err) {
                addLog(`Nu am putut trimite sau reactiona la mesajul de sugestie: ${err.message}`);
                await interaction.reply({ content: 'A aparut o eroare la trimiterea sugestiei.', ephemeral: true });
            }
        }
    }

    if (interaction.isButton()) {
        const { customId, member, guild } = interaction;
        if (customId.startsWith('create_ticket_')) {
            const categoryKey = customId.replace('create_ticket_', '');
            const ticketCategories = {
                support: { roleIds: config.supportRoleIds, name: 'Support', emoji: '🎟️' },
                reclamatie: { roleIds: config.reclamatieRoleIds, name: 'Reclamatie', emoji: '⛔' },
                donatie: { roleIds: [config.donatieRoleId], name: 'Donatie', emoji: '💵' }
            };
            const category = ticketCategories[categoryKey];
            if (!category) return;

            await interaction.deferReply({ flags: MessageFlags.Ephemeral });

            const ticketChannelName = `${categoryKey}-${member.user.username}`;

            const supportRoles = category.roleIds.map(id => guild.roles.cache.get(id)).filter(r => r);
            if (supportRoles.length === 0) {
                return interaction.editReply({ content: `Eroare: Niciun rol de suport pentru categoria "${category.name}" nu a fost gasit.` });
            }

            const existingTicket = guild.channels.cache.find(ch => ch.parentId === config.ticketCategoryId && ch.topic === member.id);
            if (existingTicket) {
                return interaction.editReply({ content: `Ai deja un ticket deschis: <#${existingTicket.id}>` });
            }

            try {
                const permissionOverwrites = [
                    { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] },
                    { id: member.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AttachFiles] },
                ];
                supportRoles.forEach(role => {
                    permissionOverwrites.push({
                        id: role.id,
                        allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory]
                    });
                });

                const channel = await guild.channels.create({
                    name: ticketChannelName,
                    type: ChannelType.GuildText,
                    parent: config.ticketCategoryId,
                    topic: member.id,
                    permissionOverwrites: permissionOverwrites,
                });

                const closeButton = new ButtonBuilder().setCustomId('close_ticket').setLabel('🔒 Inchide Ticketul').setStyle(ButtonStyle.Danger);
                const row = new ActionRowBuilder().addComponents(closeButton);

                const roleMentions = supportRoles.map(r => r.toString()).join(' ');
                const embed = new EmbedBuilder()
                    .setColor('#8f2020')
                    .setTitle(`${category.emoji} Ticket de ${category.name} deschis de catre ${member.user.username}`)
                    .setDescription(`Salut, ${member}!\n\nUn membru staff iti va prelua ticketul cat mai curand.\n\nTe rugam sa descrii problema ta cat mai detaliat posibil.`);

                await channel.send({ content: `${member} ${roleMentions}`, embeds: [embed], components: [row] });

                await interaction.editReply({ content: `Ticketul tau de ${category.name} a fost creat cu succes: <#${channel.id}>` });
                addLog(`Ticketul de ${category.name} creat de catre ${member.user.tag}: #${channel.name}`);
            } catch (error) {
                addLog(`Eroare la crearea ticketului de ${category.name}: ${error.message}`);
                await interaction.editReply({ content: `A aparut o eroare la crearea ticketului.` });
            }
        }
        if (customId === 'close_ticket') {
            const allStaffRoles = [
                ...(config.supportRoleIds || []),
                ...(config.reclamatieRoleIds || []),
                config.donatieRoleId
            ].filter(Boolean);
            
            const canClose = member.roles.cache.some(role => allStaffRoles.includes(role.id)) || member.permissions.has(PermissionFlagsBits.Administrator);
            if (!canClose) {
                return interaction.reply({ content: 'Doar membrii staff pot inchide acest ticket.', flags: MessageFlags.Ephemeral });
            }
            await interaction.reply({ content: 'Ticketul se va inchide...', flags: MessageFlags.Ephemeral });
            await closeTicket(interaction.channel, member.user);
        }
    }
  });
  return c;
}

// Comenzi noi
commands.push({ name: 'claim', description: 'Preia un ticket pentru a oferi suport.' });
commands.push({ name: 'unclaim', description: 'Renunță la un ticket preluat.' });
commands.push({ name: 'addticket', description: 'Adaugă un utilizator în ticketul curent.', options: [{ name: 'utilizator', type: 6, description: 'Utilizatorul pe care vrei să-l adaugi.', required: true }] });
commands.push({ name: 'removeticket', description: 'Scoate un utilizator din ticketul curent.', options: [{ name: 'utilizator', type: 6, description: 'Utilizatorul pe care vrei să-l scoți.', required: true }] });

// Comenzi existente
commands.push({ name: 'userinfo', description: 'Afiseaza informatii despre un utilizator.', options: [{ name: 'utilizator', type: 6, description: 'Utilizatorul despre care vrei sa vezi informatii.', required: true, }]});
commands.push({ name: 'topmembers', description: 'Afiseaza top 10 cei mai activi membri de pe server (bazat pe mesaje).'});
commands.push({ name: 'anno', description: 'Trimite un anunt in canalul curent.', options: [{ name: 'mesaj', type: 3, description: 'Mesajul pe care vrei sa il trimiti ca anunt.', required: true, }]});
commands.push({ name: 'giveaway', description: 'Porneste un giveaway in canalul curent.', options: [ { name: 'durata', type: 3, description: 'Durata giveaway-ului (ex: 10m, 1h, 2d).', required: true }, { name: 'castigatori', type: 4, description: 'Numarul de castigatori.', required: true }, { name: 'premiu', type: 3, description: 'Premiul oferit in giveaway.', required: true },]});
commands.push({ name: 'suggest', description: 'Trimite o sugestie pentru server.', options: [{ name: 'sugestie', type: 3, description: 'Sugestia pe care vrei sa o trimiti.', required: true, }]});

async function startBot() {
  if (botRunning) return "Botul este deja pornit.";
  client = createClient();
  try {
    await client.login(config.token);
    botRunning = true;
    addLog("Botul a pornit cu succes.");
    return "Botul a pornit cu succes.";
  } catch (e) {
    addLog(`Eroare la pornirea botului: ${e.message}`);
    return "Eroare la pornirea botului.";
  }
}

async function stopBot() {
  if (!botRunning) return "Botul nu este pornit.";
  saveData(messageCountsFile, messageCounts);
  saveData(ticketClaimsFile, ticketClaims);
  await client.destroy();
  client = null;
  botRunning = false;
  addLog("Botul a fost oprit.");
  return "Botul a fost oprit cu succes.";
}

async function restartBot() {
  addLog("Se restarteaza botul...");
  await stopBot();
  return await startBot();
}

const PORT = 3000;
app.use(express.json());

const panelPath = path.join(__dirname, 'panel');
app.use(express.static(panelPath));

app.get('/api/status', (req, res) => res.json({ botRunning }));
app.post('/api/bot/start', async (req, res) => res.json({ message: await startBot() }));
app.post('/api/bot/stop', async (req, res) => res.json({ message: await stopBot() }));
app.post('/api/bot/restart', async (req, res) => res.json({ message: await restartBot() }));
app.get('/api/tickets', async (req, res) => {
    if (!client) return res.status(503).json({ error: 'Botul nu este pornit.' });
    try {
        const guild = await client.guilds.fetch(config.guildId);
        const ticketPrefixes = ['support-', 'reclamatie-', 'donatie-']; 
        const channels = guild.channels.cache
            .filter(ch => 
                ch.parentId === config.ticketCategoryId && ch.type === ChannelType.GuildText &&
                ticketPrefixes.some(prefix => ch.name.startsWith(prefix))
            );
        const ticketsData = await Promise.all(channels.map(async (channel) => {
            const creatorId = channel.topic;
            let creator = 'Necunoscut';
            if (creatorId) {
                try {
                    const user = await client.users.fetch(creatorId);
                    creator = user.tag;
                } catch { creator = 'Utilizator sters'; }
            }
            const messages = await channel.messages.fetch({ limit: 25 });
            const messagesData = messages.reverse().map(msg => ({
                author: msg.author.tag, content: msg.content, timestamp: msg.createdAt,
                attachments: msg.attachments.map(att => ({ url: att.url, name: att.name }))
            }));
            return {
                id: channel.id, name: channel.name, creator: creator, messages: messagesData,
            };
        }));
        res.json(ticketsData);
    } catch (err) {
        addLog(`Eroare la preluarea ticketelor: ${err.message}`);
        res.status(500).json({ error: 'Eroare interna la preluarea ticketelor.' });
    }
});
app.post('/api/tickets/:id/close', async (req, res) => {
    if (!client) return res.status(503).json({ error: 'Botul nu este pornit.' });
    try {
        const guild = await client.guilds.fetch(config.guildId);
        const channel = await guild.channels.fetch(req.params.id);
        if (channel) {
            await closeTicket(channel, client.user);
            res.json({ message: 'Ticketul a fost inchis cu succes.' });
        } else { res.status(404).json({ error: 'Ticketul nu a fost gasit.' }); }
    } catch (err) {
        addLog(`Eroare la inchiderea ticketului din panou: ${err.message}`);
        res.status(500).json({ error: 'Eroare la inchiderea ticketului.' });
    }
});
app.post('/api/tickets/:id/reply', async (req, res) => {
    if (!client) return res.status(503).json({ error: 'Botul nu este pornit.' });
    const { message } = req.body;
    if (!message) return res.status(400).json({ error: 'Mesajul nu poate fi gol.' });
    try {
        const guild = await client.guilds.fetch(config.guildId);
        const channel = await guild.channels.fetch(req.params.id);
        if (channel && channel.isTextBased()) {
            await channel.send({ content: `${message}`});
            addLog(`Mesaj trimis din panou in #${channel.name}: ${message}`);
            res.json({ message: 'Mesajul a fost trimis cu succes.' });
        } else {
            res.status(404).json({ error: 'Tichetul nu a fost gasit sau nu este un canal text.' });
        }
    } catch (err) {
        addLog(`Eroare la trimiterea mesajului din panou: ${err.message}`);
        res.status(500).json({ error: 'Eroare la trimiterea mesajului.' });
    }
});
app.get('/api/fivem-status', (req, res) => {
    res.json(fivemStatus);
});


setInterval(async () => {
    await fetchFiveMStatus();
    await updateStatusEmbed();
    await updateServerStatsEmbed();
}, 5000);

setInterval(() => {
    saveData(messageCountsFile, messageCounts);
    saveData(ticketClaimsFile, ticketClaims);
}, 300000); 

server.listen(PORT, () => {
  addLog(`Madness Bot a pornit si panelul s-a incarcat cu succes.`);
  fetchFiveMStatus();
  updateServerStatsEmbed();
});