NOTGEOMETRY DISCORD BOT

Files:
- index.js: bot code and automatic slash-command registration
- package.json: Node.js dependencies and start command
- .env.example: template for environment variables
- data/: stores user conversation history and bot settings at runtime

SETUP
1. Upload the ZIP contents to your Node.js host.
2. Set the environment variables from .env.example in the host's environment-variable panel.
3. Install dependencies with: npm install
4. Start the bot with: npm start

DISCORD SETUP
- Invite the bot with the bot and applications.commands scopes.
- Enable the Message Content Intent in the Discord Developer Portal.
- Set GUILD_ID to your server ID for fast server-specific slash-command registration.
- If GUILD_ID is omitted, commands are registered globally and may take longer to appear.

SECURITY
- Never share your real DISCORD_TOKEN or KADO_API_KEY.
- Do not upload a real .env file into a public repository.
