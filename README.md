# Skylight Everyday for Dot

Connect Dot to one Skylight household on your Mac. Ask Dot to add groceries, check off a routine or move a one-time chore.

**[Download the Mac ZIP](https://github.com/marcuscortez6-source/skylight-everyday/releases/latest/download/Skylight-Everyday-Mac.zip)** · [Release and checksum](https://github.com/marcuscortez6-source/skylight-everyday/releases/latest)

Version 1.1.1 fixes the login Keychain lookup and checks it before asking for your Skylight credentials. You can start it from Apple’s Script Editor without opening Terminal. No GitHub account or paid Apple developer membership is required.

## Before you start

- Use a Mac with the desktop app configured for [local Codex MCP servers](https://developers.openai.com/codex/mcp/). Sign in to [Skylight](https://ourskylight.com/) and confirm you can see the household you want.
- This independent, unsigned source package requests **full Skylight account access**. Dot’s nine tools work with one selected household. Changes are visible to household members. Information Dot reads may appear in chat. Continue only if you trust the source and accept that access.
- Setup looks for Node.js 22 or newer in ChatGPT, Codex and common Mac locations. If needed, install [Node.js LTS](https://nodejs.org/) first. The connector’s libraries are included.

## Open the setup window

1. Unzip **Skylight-Everyday-Mac.zip** in Finder. Open **Open Setup.applescript** in Script Editor. Keep the folder together.
2. Review the source. Click **▶ Run** or press **Command-R**. Select the extracted folder if prompted. [Apple’s guide to Script Editor](https://support.apple.com/guide/script-editor/run-a-script-scpedt1069/mac) shows how to run a script.
3. In the Christmas welcome window, click **Continue**. Enter your own Skylight login and any emailed code in the Mac window. Keep credentials out of chat.
4. Choose your household. Confirm its name, then click **Install and Connect**. Setup leaves your lists and chores unchanged.
5. Quit and reopen Dot. Start a new chat and ask **“Use Skylight Everyday to show me my household and lists.”** Check the result before making a change.

If macOS blocks any file, stop and compare the exact warning with [Apple’s guidance](https://support.apple.com/en-us/102445). Leave security protections on. A managed Mac may require your administrator’s help.

### Ask Dot to help

If Dot can run local tools, you can start with this request instead. You may need to approve the download and opening the window.

> Help me install Skylight Everyday from https://github.com/marcuscortez6-source/skylight-everyday/releases/tag/v1.1.1 on this Mac. Verify the Mac ZIP against its published SHA-256, check the source and local MCP support, and use Node.js 22 or later to run setup.mjs. Stop on any security warning. Let me handle the setup window privately. Don’t read the window, type for me or ask for my credentials.

## Everyday requests

| Ask Dot | What happens |
| --- | --- |
| “Add coffee to my Grocery List.” | Dot adds it if missing or reopens a previously checked item. |
| “Check off coffee.” | Dot looks for one matching list item and checks it off. |
| “Mark my 9 am plant watering done for today.” | Dot targets today’s occurrence. For an up-for-grabs chore, say who completed it. |
| “Move Friday’s one-time package pickup to Saturday.” | Dot checks the original task and the new date before moving it. |

Dot checks the result after each change. If it cannot verify the result, check Skylight before trying again. Use Skylight for schedule changes to repeating or linked tasks. The connector has no tools for deleting entries, sending invitations or placing orders.

## Update or disconnect

For an update, use a fresh download, run setup and choose **Sign In Again**. Use the same option to switch households or repair the Node path after moving the desktop app. There are no automatic updates.

To disconnect, open setup and choose **Disconnect…**, confirm and restart Dot. Setup removes the local connector, its settings entry, encrypted session and Keychain item. The household stays in Skylight. A session may remain valid on Skylight’s servers.

## What runs on your Mac

- The [Script Editor source](Open%20Setup.applescript) finds Node and starts [setup.mjs](setup.mjs). The installer uses native Mac windows. It starts no local web server and needs no administrator privileges.
- The login goes to `app.ourskylight.com`. Setup never saves your password. It stores an encrypted session under `~/.local/share/skylight-everyday` with a key in your login Keychain. Other software under your Mac login could use that session.
- Setup registers `skylight_everyday` in Codex settings with approval for writes. Dot can use six read operations and three operations that can make changes.
- You can also run `node setup.mjs` from the extracted folder for the Mac window, or `node setup.mjs --terminal` for text prompts. Use `node --test tests/*.test.mjs` from the source repository for offline tests with simulated accounts and Keychain.

This project uses [skylight-mcp](https://github.com/chrischall/skylight-mcp). See [third-party notices](THIRD_PARTY_NOTICES.md) for the included libraries.
