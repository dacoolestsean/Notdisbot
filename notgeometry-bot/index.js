require("dotenv").config();
const express = require("express");

const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");

const {
  Client,
  GatewayIntentBits,
  Partials,
  Events,
  MessageFlags,
  AttachmentBuilder,
  REST,
  Routes,
  SlashCommandBuilder
} = require("discord.js");

const required = ["DISCORD_TOKEN", "CLIENT_ID", "KADO_API_KEY"];
for (const name of required) {
  if (!process.env[name]) {
    console.error(`Missing environment variable: ${name}`);
    process.exit(1);
  }
}

const commands = [
  new SlashCommandBuilder().setName("help").setDescription("Show bot commands"),
  new SlashCommandBuilder()
    .setName("personality")
    .setDescription("Change my personality")
    .addStringOption(option => option.setName("text").setDescription("New personality").setRequired(true).setMaxLength(1500)),
  new SlashCommandBuilder().setName("memory").setDescription("Check your conversation memory"),
  new SlashCommandBuilder().setName("reset").setDescription("Clear your conversation memory")
].map(command => command.toJSON());

async function registerCommands() {
  const rest = new REST({ version: "10" }).setToken(process.env.DISCORD_TOKEN);
  const route = process.env.GUILD_ID
    ? Routes.applicationGuildCommands(process.env.CLIENT_ID, process.env.GUILD_ID)
    : Routes.applicationCommands(process.env.CLIENT_ID);
  await rest.put(route, { body: commands });
  console.log("Slash commands registered!");
}

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
  partials: [Partials.Channel]
});

const API_URL = "https://api.kado.so/v1/chat/completions";
const DATA_DIR = path.join(__dirname, "data");
const HISTORY_FILE = path.join(DATA_DIR, "history.json");
const SETTINGS_FILE = path.join(DATA_DIR, "settings.json");
const MAX_HISTORY_MESSAGES = 16;
const MAX_FILE_SIZE = 8 * 1024 * 1024;

fs.mkdirSync(DATA_DIR, { recursive: true });

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch { return fallback; }
}

function writeJson(file, value) {
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
}

let histories = readJson(HISTORY_FILE, {});
let settings = readJson(SETTINGS_FILE, {
  personality: process.env.PERSONALITY || "You are a helpful, playful tsundere assistant. Be kind, concise, and useful."
});

function getSafetyIdentifier(userId) {
  const salt = process.env.SAFETY_ID_SALT || "kado-discord-bot-v1";
  return createHash("sha256").update(`${salt}:${userId}`).digest("hex");
}

function cleanMessage(content) {
  return content.replace(/<@!?\d+>/g, "").replace(/<@&\d+>/g, "").trim();
}

function extractCodeFile(answer) {
  const match = answer.match(/```([a-zA-Z0-9_+-]*)[ \t]*\r?\n([\s\S]*?)```/);
  if (!match) return null;
  const language = (match[1] || "").toLowerCase();
  const code = match[2].trim();
  if (!code) return null;

  const extensions = {
    html: "html", htm: "html", css: "css", js: "js", javascript: "js",
    ts: "ts", typescript: "ts", json: "json", txt: "txt", md: "md",
    markdown: "md", py: "py", python: "py", xml: "xml", svg: "svg",
    yaml: "yml", yml: "yml"
  };
  let extension = extensions[language];
  if (!extension && /<!doctype\s+html|<html[\s>]/i.test(code)) extension = "html";
  if (!extension) return null;

  const buffer = Buffer.from(code, "utf8");
  if (buffer.length > MAX_FILE_SIZE) return null;
  const botName = (process.env.BOT_NAME || "notgeometry").toLowerCase().replace(/[^a-z0-9_-]/g, "") || "bot";
  return { buffer, name: `${botName}-output.${extension}` };
}

async function generateReply(userId, userName, userText) {
  const history = (Array.isArray(histories[userId]) ? histories[userId] : []).filter(
    message => message && ["user", "assistant"].includes(message.role) && typeof message.content === "string"
  );

  const messages = [
    {
      role: "system",
      content: `${settings.personality}

Your name is ${process.env.BOT_NAME || "Kado"}.

CURRENT DISCORD USER:
Name: ${userName}
Discord User ID: ${userId}

USER IDENTITY RULES:
- Always recognize the current user's Discord name.
- Address them by their name when appropriate.
- Each Discord user has their own separate conversation history.
- Never confuse different Discord users.
- Never attribute another user's messages or actions to the current user.
- Never blame the current user for something another person said.
- Never assume two users are the same person.

LANGUAGE RULES:
- Always reply in English unless explicitly asked otherwise.

CODE RULES:
- When generating code, put complete code in a fenced code block.
- Always specify the programming language.
- For HTML websites, use a fenced html code block.
- The bot converts supported code blocks into Discord attachments.

Reply in Discord-friendly plain text.`
    },
    ...history,
    { role: "user", content: userText }
  ];

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60000);
  let response;
  let body;

  try {
    response = await fetch(API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.KADO_API_KEY}`,
        "Content-Type": "application/json",
        Accept: "application/json"
      },
      body: JSON.stringify({
        model: process.env.KADO_MODEL || "kado",
        safety_identifier: getSafetyIdentifier(userId),
        messages,
        max_tokens: 3000
      }),
      signal: controller.signal
    });
    body = await response.text();
  } catch (error) {
    if (error.name === "AbortError") throw new Error("Kado request timed out.");
    throw new Error(`Network error: ${error.message}`);
  } finally {
    clearTimeout(timeout);
  }

  let data;
  try { data = body ? JSON.parse(body) : {}; }
  catch { data = { raw: body }; }

  if (!response.ok) {
    const detail = data?.error?.message || data?.message || data?.detail || data?.raw || response.statusText || "Unknown API error";
    console.error("Kado API error:", data);
    throw new Error(`Kado HTTP ${response.status}: ${String(detail).slice(0, 300)}`);
  }

  const answer = data?.choices?.[0]?.message?.content;
  if (typeof answer !== "string" || !answer.trim()) throw new Error("Kado returned an empty response.");

  histories[userId] = [...history, { role: "user", content: userText }, { role: "assistant", content: answer }].slice(-MAX_HISTORY_MESSAGES);
  writeJson(HISTORY_FILE, histories);
  return answer.trim();
}

client.once(Events.ClientReady, readyClient => {
  console.log(`Logged in as ${readyClient.user.tag}`);
  console.log(`Kado model: ${process.env.KADO_MODEL || "kado"}`);
});

client.on(Events.MessageCreate, async message => {
  if (message.author.bot || !message.guild) return;
  if (!client.user || !message.mentions.users.has(client.user.id)) return;

  const prompt = cleanMessage(message.content);
  if (!prompt) {
    await message.reply("Hmph! You mentioned me! Give me something to work with.");
    return;
  }

  const userName = message.member?.displayName || message.author.globalName || message.author.username;
  await message.channel.sendTyping().catch(() => {});

  try {
    const answer = await generateReply(message.author.id, userName, prompt);
    const codeFile = extractCodeFile(answer);

    if (codeFile) {
      const explanation = answer.replace(/```[a-zA-Z0-9_+-]*[ \t]*\r?\n[\s\S]*?```/, "").trim();
      await message.reply({
        content: (explanation || "H-Hmph! Here's your file. Don't lose it, B-BAKA!").slice(0, 1900),
        files: [new AttachmentBuilder(codeFile.buffer, { name: codeFile.name })],
        allowedMentions: { repliedUser: false }
      });
    } else {
      const chunks = answer.match(/[\s\S]{1,1900}/g) || ["(Empty response)"];
      await message.reply({ content: chunks[0], allowedMentions: { repliedUser: false } });
      for (const chunk of chunks.slice(1)) await message.channel.send(chunk);
    }
  } catch (error) {
    console.error("Bot reply failed:", error);
    await message.reply({
      content: `I couldn't reach Kado: ${error.message.slice(0, 300)}`,
      allowedMentions: { repliedUser: false }
    }).catch(() => {});
  }
});

client.on(Events.InteractionCreate, async interaction => {
  if (!interaction.isChatInputCommand()) return;
  try {
    if (interaction.commandName === "help") {
      await interaction.reply({
        content: [
          "**How to use me**",
          "• Mention me with @Bot to chat.",
          "• /personality changes my personality.",
          "• /memory checks your conversation memory.",
          "• /reset clears your conversation history.",
          "• /help displays this message.",
          "• Ask me for code to receive supported files."
        ].join("\n"),
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    if (interaction.commandName === "personality") {
      settings.personality = interaction.options.getString("text", true);
      writeJson(SETTINGS_FILE, settings);
      await interaction.reply({ content: "Hmph! Personality updated!", flags: MessageFlags.Ephemeral });
      return;
    }

    if (interaction.commandName === "memory") {
      const count = (Array.isArray(histories[interaction.user.id]) ? histories[interaction.user.id] : []).length;
      await interaction.reply({ content: `I remember ${count} messages for you.`, flags: MessageFlags.Ephemeral });
      return;
    }

    if (interaction.commandName === "reset") {
      delete histories[interaction.user.id];
      writeJson(HISTORY_FILE, histories);
      await interaction.reply({ content: "Your conversation memory has been cleared.", flags: MessageFlags.Ephemeral });
      return;
    }
  } catch (error) {
    console.error("Interaction error:", error);
    const result = { content: "Something went wrong handling that command.", flags: MessageFlags.Ephemeral };
    if (interaction.deferred || interaction.replied) await interaction.followUp(result).catch(() => {});
    else await interaction.reply(result).catch(() => {});
  }
});

client.on(Events.Error, error => console.error("Discord client error:", error));

async function startBot() {
  try {
    await registerCommands();
    await client.login(process.env.DISCORD_TOKEN);
  } catch (error) {
    console.error("Startup failed:", error);
    process.exit(1);
  }
}

const app = express();

app.get("/health", (req, res) => {
  res.status(200).json({
    status: "ok",
    discord: client.isReady() ? "ready" : "connecting"
  });
});

const PORT = process.env.PORT || 3000;

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Health server running on port ${PORT}`);
});

startBot();
