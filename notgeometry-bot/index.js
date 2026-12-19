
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

// ==========================================
// CONFIGURATION
// ==========================================

const ERROR_TEXT = {
  timeout: "Ugh! The request timed out! I can't wait forever, BAKA! 😤",
  network: "H-Hey! I can't reach the API! Check the connection! 💢",
  api: "N-Nani?! The API rejected my request! Try again later! 😭",
  image: "I couldn't process that image! Check its format or size! 😤",
  empty: "I tried to answer, but got nothing back! MOU! 😒",
  generic: "Something went wrong! It's not my fault! 💢",
  command: "I couldn't process that command! Try again, dummy!"
};

const required = ["DISCORD_TOKEN", "CLIENT_ID", "KADO_API_KEY"];

for (const name of required) {
  if (!process.env[name]) {
    console.error(`Missing environment variable: ${name}`);
    process.exit(1);
  }
}

const API_URL = "https://api.kado.so/v1/chat/completions";

const DATA_DIR = path.join(__dirname, "data");
const HISTORY_FILE = path.join(DATA_DIR, "history.json");
const SETTINGS_FILE = path.join(DATA_DIR, "settings.json");

const MAX_HISTORY_MESSAGES = 16;
const MAX_FILE_SIZE = 8 * 1024 * 1024;
const MAX_IMAGES = 3;
const MAX_IMAGE_BYTES = 900 * 1024;

fs.mkdirSync(DATA_DIR, { recursive: true });

// ==========================================
// SLASH COMMANDS
// ==========================================

const commands = [
  new SlashCommandBuilder()
    .setName("help")
    .setDescription("Show bot commands"),

  new SlashCommandBuilder()
    .setName("personality")
    .setDescription("Change my personality")
    .addStringOption(option =>
      option.setName("text")
        .setDescription("New personality")
        .setRequired(true)
        .setMaxLength(1500)
    ),

  new SlashCommandBuilder()
    .setName("memory")
    .setDescription("Check your conversation memory"),

  new SlashCommandBuilder()
    .setName("reset")
    .setDescription("Clear your conversation memory")
].map(command => command.toJSON());

// ==========================================
// DISCORD CLIENT
// ==========================================

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent
  ],
  partials: [Partials.Channel]
});

// ==========================================
// STORAGE
// ==========================================

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
}

let histories = readJson(HISTORY_FILE, {});

let settings = readJson(SETTINGS_FILE, {
  personality:
    process.env.PERSONALITY ||
    "You are a helpful, playful tsundere assistant. Be kind, concise, funny, and useful."
});

function getSafetyIdentifier(userId) {
  const salt = process.env.SAFETY_ID_SALT || "kado-discord-bot-v1";

  return createHash("sha256")
    .update(`${salt}:${userId}`)
    .digest("hex");
}

// ==========================================
// SPONSOR FILTER
// ==========================================

function removeSponsoredFooter(answer, userText = "") {
  // Preserve promotional information when explicitly requested.
  const explicitlyRequested =
    /\b(sponsor(?:ed)?|advertisement|kado discord|discord invite|invite link)\b/i
      .test(userText);

  if (explicitlyRequested) return answer;

  // Remove an unsolicited Kado-sponsored footer at the end.
  const sponsorPattern =
    /(?:\r?\n){1,}\s*(?:—\s*)?Sponsored by Kado\b[\s\S]*$/i;

  const cleaned = answer.replace(sponsorPattern, "").trim();

  if (cleaned !== answer.trim()) {
    console.log("Removed unsolicited Kado sponsored footer.");
  }

  return cleaned || answer.trim();
}

// ==========================================
// MESSAGE HELPERS
// ==========================================

function cleanMessage(content) {
  return content
    .replace(/<@!?\d+>/g, "")
    .replace(/<@&\d+>/g, "")
    .trim();
}

function isImageAttachment(attachment) {
  const mime = attachment.contentType || "";
  const filename = attachment.name || "";

  return (
    mime.startsWith("image/") ||
    /\.(png|jpe?g|webp)$/i.test(filename)
  );
}

// ==========================================
// IMAGE RECOGNITION
// ==========================================

async function downloadImages(message) {
  const attachments = [...message.attachments.values()]
    .filter(isImageAttachment)
    .slice(0, MAX_IMAGES);

  const imageParts = [];
  let totalBytes = 0;

  for (const attachment of attachments) {
    if (
      attachment.size > MAX_IMAGE_BYTES ||
      totalBytes + attachment.size > MAX_IMAGE_BYTES
    ) {
      throw new Error(ERROR_TEXT.image);
    }

    const response = await fetch(attachment.url);

    if (!response.ok) {
      throw new Error(ERROR_TEXT.image);
    }

    const mime = (
      response.headers.get("content-type") || ""
    ).split(";")[0].toLowerCase();

    if (!["image/png", "image/jpeg", "image/webp"].includes(mime)) {
      throw new Error(ERROR_TEXT.image);
    }

    const buffer = Buffer.from(await response.arrayBuffer());

    if (
      buffer.length > MAX_IMAGE_BYTES ||
      totalBytes + buffer.length > MAX_IMAGE_BYTES
    ) {
      throw new Error(ERROR_TEXT.image);
    }

    totalBytes += buffer.length;

    imageParts.push({
      type: "image_url",
      image_url: {
        url: `data:${mime};base64,${buffer.toString("base64")}`
      }
    });
  }

  return imageParts;
}

// ==========================================
// CODE FILE GENERATION
// ==========================================

function extractCodeFile(answer) {
  const match = answer.match(
    /```([a-zA-Z0-9_+-]*)[ \t]*\r?\n([\s\S]*?)```/
  );

  if (!match) return null;

  const language = (match[1] || "").toLowerCase();
  const code = match[2].trim();

  if (!code) return null;

  const extensions = {
    html: "html",
    htm: "html",
    css: "css",
    js: "js",
    javascript: "js",
    ts: "ts",
    typescript: "ts",
    json: "json",
    txt: "txt",
    md: "md",
    markdown: "md",
    py: "py",
    python: "py",
    xml: "xml",
    svg: "svg",
    yaml: "yml",
    yml: "yml"
  };

  let extension = extensions[language];

  if (!extension && /<!doctype\s+html|<html[\s>]/i.test(code)) {
    extension = "html";
  }

  if (!extension) return null;

  const buffer = Buffer.from(code, "utf8");

  if (buffer.length > MAX_FILE_SIZE) return null;

  const botName = (process.env.BOT_NAME || "notgeometry")
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "") || "bot";

  return {
    buffer,
    name: `${botName}-output.${extension}`
  };
}

// ==========================================
// AI RESPONSE
// ==========================================

async function generateReply(userId, userName, userText, imageParts = []) {
  const history = (
    Array.isArray(histories[userId]) ? histories[userId] : []
  ).filter(message =>
    message &&
    ["user", "assistant"].includes(message.role) &&
    typeof message.content === "string"
  );

  const systemPrompt = `${settings.personality}

Your name is ${process.env.BOT_NAME || "Kado"}.

CURRENT DISCORD USER:
Name: ${userName}
Discord User ID: ${userId}

USER IDENTITY:
- Recognize the current user's Discord name.
- Each user has a separate conversation history.
- Never confuse different users.

LANGUAGE:
- Reply in English unless explicitly asked otherwise.

IMAGE RULES:
- Inspect attached images when provided.
- Describe only what you can identify.
- Never pretend to have seen an image you did not receive.
- Admit when an image is unclear.

SPONSOR AND ADVERTISEMENT RULES:
- Do not append unsolicited advertisements.
- Do not add sponsored footers to normal answers.
- Do not randomly promote Kado or its Discord community.
- Only discuss sponsorships when the user asks about them.
- Answer the actual question instead of turning replies into advertisements.

CODE RULES:
- Put complete code in fenced code blocks.
- Always specify the programming language.
- For HTML websites, use fenced html code blocks.
- Supported code blocks may be sent as file attachments.

Reply in Discord-friendly plain text.`;

  const userContent = imageParts.length
    ? [
        {
          type: "text",
          text: userText || "Please describe this image."
        },
        ...imageParts
      ]
    : userText;

  const messages = [
    { role: "system", content: systemPrompt },
    ...(imageParts.length ? history.slice(-6) : history),
    { role: "user", content: userContent }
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
    if (error.name === "AbortError") {
      throw new Error(ERROR_TEXT.timeout);
    }

    console.error("Kado network error:", error);
    throw new Error(ERROR_TEXT.network);

  } finally {
    clearTimeout(timeout);
  }

  let data;

  try {
    data = body ? JSON.parse(body) : {};
  } catch {
    data = { raw: body };
  }

  if (!response.ok) {
    console.error("Kado API error:", data);
    throw new Error(ERROR_TEXT.api);
  }

  const rawAnswer = data?.choices?.[0]?.message?.content;

  let answer = typeof rawAnswer === "string"
    ? rawAnswer
    : Array.isArray(rawAnswer)
      ? rawAnswer
          .filter(part => part.type === "text")
          .map(part => part.text || "")
          .join("\n")
      : "";

  if (!answer.trim()) {
    throw new Error(ERROR_TEXT.empty);
  }

  answer = removeSponsoredFooter(answer, userText);

  histories[userId] = [
    ...history,
    {
      role: "user",
      content: userText ||
        `[Attached ${imageParts.length} image(s)]`
    },
    {
      role: "assistant",
      content: answer
    }
  ].slice(-MAX_HISTORY_MESSAGES);

  writeJson(HISTORY_FILE, histories);

  return answer.trim();
}

// ==========================================
// MESSAGE HANDLER
// ==========================================

client.on(Events.MessageCreate, async message => {
  if (message.author.bot || !message.guild) return;

  if (!client.user || !message.mentions.users.has(client.user.id)) {
    return;
  }

  const prompt = cleanMessage(message.content);

  const imageAttachments = [...message.attachments.values()]
    .filter(isImageAttachment);

  if (!prompt && imageAttachments.length === 0) {
    await message.reply(
      "Hmph! You mentioned me! Give me something to work with, dummy! 💢"
    );
    return;
  }

  const userName =
    message.member?.displayName ||
    message.author.globalName ||
    message.author.username;

  await message.channel.sendTyping().catch(() => {});

  try {
    const images = await downloadImages(message);

    const answer = await generateReply(
      message.author.id,
      userName,
      prompt,
      images
    );

    const codeFile = extractCodeFile(answer);

    if (codeFile) {
      const explanation = answer
        .replace(
          /```[a-zA-Z0-9_+-]*[ \t]*\r?\n[\s\S]*?```/,
          ""
        )
        .trim();

      await message.reply({
        content: (
          explanation ||
          "H-Hmph! Here's your file. Don't lose it, B-BAKA!"
        ).slice(0, 1900),
        files: [
          new AttachmentBuilder(codeFile.buffer, {
            name: codeFile.name
          })
        ],
        allowedMentions: { repliedUser: false }
      });

    } else {
      const chunks = answer.match(/[\s\S]{1,1900}/g) ||
        ["(Empty response)"];

      await message.reply({
        content: chunks[0],
        allowedMentions: { repliedUser: false }
      });

      for (const chunk of chunks.slice(1)) {
        await message.channel.send(chunk);
      }
    }

  } catch (error) {
    console.error("Bot reply failed:", error);

    await message.reply({
      content: error.message || ERROR_TEXT.generic,
      allowedMentions: { repliedUser: false }
    }).catch(() => {});
  }
});

// ==========================================
// SLASH COMMAND HANDLER
// ==========================================

client.on(Events.InteractionCreate, async interaction => {
  if (!interaction.isChatInputCommand()) return;

  try {
    if (interaction.commandName === "help") {
      await interaction.reply({
        content: [
          "**How to use me**",
          "• Mention me with @Bot to chat.",
          "• Attach images to ask me about them.",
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
      settings.personality =
        interaction.options.getString("text", true);

      writeJson(SETTINGS_FILE, settings);

      await interaction.reply({
        content: "Hmph! Personality updated! 💢",
        flags: MessageFlags.Ephemeral
      });

      return;
    }

    if (interaction.commandName === "memory") {
      const count = (
        Array.isArray(histories[interaction.user.id])
          ? histories[interaction.user.id]
          : []
      ).length;

      await interaction.reply({
        content: `I remember ${count} messages for you. Hmph!`,
        flags: MessageFlags.Ephemeral
      });

      return;
    }

    if (interaction.commandName === "reset") {
      delete histories[interaction.user.id];
      writeJson(HISTORY_FILE, histories);

      await interaction.reply({
        content: "Hmph! Your conversation memory is cleared!",
        flags: MessageFlags.Ephemeral
      });

      return;
    }

  } catch (error) {
    console.error("Interaction error:", error);

    const result = {
      content: ERROR_TEXT.command,
      flags: MessageFlags.Ephemeral
    };

    if (interaction.deferred || interaction.replied) {
      await interaction.followUp(result).catch(() => {});
    } else {
      await interaction.reply(result).catch(() => {});
    }
  }
});

// ==========================================
// DISCORD CLIENT ERRORS
// ==========================================

client.on(Events.Error, error => {
  console.error("Discord client error:", error);
});

// ==========================================
// STARTUP
// ==========================================

async function registerCommands() {
  const rest = new REST({ version: "10" })
    .setToken(process.env.DISCORD_TOKEN);

  const route = process.env.GUILD_ID
    ? Routes.applicationGuildCommands(
        process.env.CLIENT_ID,
        process.env.GUILD_ID
      )
    : Routes.applicationCommands(process.env.CLIENT_ID);

  await rest.put(route, { body: commands });
  console.log("Slash commands registered!");
}

async function startBot() {
  try {
    await registerCommands();
    await client.login(process.env.DISCORD_TOKEN);
  } catch (error) {
    console.error("Startup failed:", error);
    process.exit(1);
  }
}

// ==========================================
// RENDER HEALTH SERVER
// ==========================================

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
