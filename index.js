const {
  Client,
  GatewayIntentBits,
  REST,
  Routes,
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  PermissionFlagsBits,
} = require('discord.js');

const TOKEN = process.env.DISCORD_TOKEN;
const CLIENT_ID = process.env.CLIENT_ID;
const TIME_ZONE = 'Asia/Baghdad';

if (!TOKEN || !CLIENT_ID) {
  console.error('Missing DISCORD_TOKEN or CLIENT_ID environment variables.');
  process.exit(1);
}

const client = new Client({
  intents: [GatewayIntentBits.Guilds],
});

// تخزين الجلسات في الذاكرة (ملاحظة: يصفّر عند إعادة تشغيل السيرفر)
const sessions = new Map();
let sessionCounter = 0;

function formatBaghdadTime(date = new Date()) {
  return new Intl.DateTimeFormat('ar-IQ', {
    timeZone: TIME_ZONE,
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

function buildSessionEmbed(session) {
  const attendeesList =
    session.attendees.size > 0
      ? Array.from(session.attendees.values())
          .map((u, i) => `${i + 1}. ${u}`)
          .join('\n')
      : 'لا يوجد مسجلون بعد';

  const statusText = session.isOpen ? '🟢 مفتوحة' : '🔴 مغلقة';
  const color = session.isOpen ? 0x2ecc71 : 0xe74c3c;

  return new EmbedBuilder()
    .setTitle(`نظام البصمة — جلسة #${session.number}`)
    .setDescription(session.title || 'تسجيل حضور أعضاء KA')
    .setColor(color)
    .addFields(
      { name: 'الحالة', value: statusText, inline: true },
      { name: 'عدد الحضور', value: `${session.attendees.size}`, inline: true },
      { name: 'الوقت (بغداد)', value: session.openedAt, inline: false },
      { name: 'قائمة الحضور', value: attendeesList.slice(0, 1024), inline: false }
    )
    .setFooter({ text: 'KA BOTS • نظام البصمة' });
}

function buildSessionRow(sessionId, isOpen) {
  const button = new ButtonBuilder()
    .setCustomId(`checkin_${sessionId}`)
    .setLabel(isOpen ? 'بصمة / تسجيل حضور' : 'الجلسة مغلقة')
    .setStyle(isOpen ? ButtonStyle.Primary : ButtonStyle.Secondary)
    .setDisabled(!isOpen);

  return new ActionRowBuilder().addComponents(button);
}

const commands = [
  new SlashCommandBuilder()
    .setName('session')
    .setDescription('إدارة جلسات البصمة والحضور')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) =>
      sub
        .setName('open')
        .setDescription('فتح جلسة بصمة جديدة')
        .addStringOption((opt) =>
          opt.setName('title').setDescription('عنوان الجلسة (اختياري)').setRequired(false)
        )
    )
    .addSubcommand((sub) =>
      sub.setName('close').setDescription('إغلاق جلسة البصمة الحالية في هذه القناة')
    )
    .addSubcommand((sub) =>
      sub.setName('reopen').setDescription('إعادة فتح جلسة البصمة في هذه القناة')
    ),
].map((c) => c.toJSON());

async function registerCommands() {
  const rest = new REST({ version: '10' }).setToken(TOKEN);
  await rest.put(Routes.applicationCommands(CLIENT_ID), { body: commands });
  console.log('Slash commands registered.');
}

client.once('ready', async () => {
  console.log(`Logged in as ${client.user.tag}`);
  try {
    await registerCommands();
  } catch (err) {
    console.error('Failed to register commands:', err);
  }
});

client.on('interactionCreate', async (interaction) => {
  try {
    if (interaction.isChatInputCommand() && interaction.commandName === 'session') {
      const sub = interaction.options.getSubcommand();
      const channelId = interaction.channelId;

      if (sub === 'open') {
        sessionCounter += 1;
        const sessionId = `${channelId}_${sessionCounter}`;
        const session = {
          id: sessionId,
          number: sessionCounter,
          channelId,
          messageId: null,
          title: interaction.options.getString('title'),
          openedAt: formatBaghdadTime(),
          isOpen: true,
          attendees: new Map(),
        };

        const msg = await interaction.reply({
          embeds: [buildSessionEmbed(session)],
          components: [buildSessionRow(sessionId, true)],
          fetchReply: true,
        });

        session.messageId = msg.id;
        sessions.set(channelId, session);
        return;
      }

      const session = sessions.get(channelId);
      if (!session) {
        return interaction.reply({
          content: 'ماكو جلسة مسجلة في هاي القناة.',
          ephemeral: true,
        });
      }

      if (sub === 'close') {
        session.isOpen = false;
      } else if (sub === 'reopen') {
        session.isOpen = true;
      }

      const channelMsg = await interaction.channel.messages.fetch(session.messageId).catch(() => null);
      if (channelMsg) {
        await channelMsg.edit({
          embeds: [buildSessionEmbed(session)],
          components: [buildSessionRow(session.id, session.isOpen)],
        });
      }

      await interaction.reply({
        content: sub === 'close' ? 'تم إغلاق الجلسة.' : 'تم إعادة فتح الجلسة.',
        ephemeral: true,
      });
      return;
    }

    if (interaction.isButton() && interaction.customId.startsWith('checkin_')) {
      const session = sessions.get(interaction.channelId);
      if (!session || !session.isOpen || session.messageId !== interaction.message.id) {
        return interaction.reply({
          content: 'هاي الجلسة مغلقة أو غير فعالة.',
          ephemeral: true,
        });
      }

      const userId = interaction.user.id;
      if (session.attendees.has(userId)) {
        session.attendees.delete(userId);
      } else {
        session.attendees.set(userId, `<@${userId}>`);
      }

      await interaction.update({
        embeds: [buildSessionEmbed(session)],
        components: [buildSessionRow(session.id, true)],
      });
    }
  } catch (err) {
    console.error('Interaction error:', err);
    if (interaction.replied || interaction.deferred) {
      await interaction.followUp({ content: 'صار خطأ أثناء تنفيذ الأمر.', ephemeral: true }).catch(() => {});
    } else {
      await interaction.reply({ content: 'صار خطأ أثناء تنفيذ الأمر.', ephemeral: true }).catch(() => {});
    }
  }
});
client.on('guildMemberAdd', async (member) => {
  const channel = member.guild.systemChannel;
  if (!channel) return;

  const embed = new EmbedBuilder()
    .setColor(0x2b2d31)
    .setTitle('Welcome to KA')
    .setDescription(`Welcome ${member}`)
    .setThumbnail(member.user.displayAvatarURL())
    .setTimestamp();

  await channel.send({ embeds: [embed] }).catch(() => {});
});

client.login(TOKEN);
