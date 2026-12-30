# Skylight Everyday for Dot

Ask Dot to add groceries, check off a routine or move a one-time chore in Skylight. The connector runs locally on a Mac when you ask for it.

**[Download Skylight Everyday for Mac](https://github.com/marcuscortez6-source/skylight-everyday/releases/latest/download/Skylight-Everyday-Mac.zip)** · [Release notes and verification](https://github.com/marcuscortez6-source/skylight-everyday/releases/latest)

You need the desktop app with [local MCP support](https://developers.openai.com/codex/mcp/). No GitHub account is required to download the ZIP. Sign in to [Skylight](https://ourskylight.com/) with your own account first and make sure you can see the household you want to use.

**Before you install**

This independent connector is unsigned. Its sign-in requests full Skylight account access, even though the tools below limit what Dot can do. Only continue if you trust the source and accept that access. The download contains no household, invite or sign-in details.

## Connect once

1. Download the **Mac ZIP** above and double-click it in Finder. Keep the extracted folder together.
2. Open **Skylight Everyday** and double-click **Connect Skylight.command**. If macOS blocks the file, stop and check the exact alert against [Apple’s guidance](https://support.apple.com/en-us/102445). Leave your Mac’s security protections enabled.
3. In Terminal, read the prompts. Enter your own email, password and any verification code there. Nothing appears while you type. Keep credentials out of chat.
4. Choose your household by number. Confirm the name before approving installation. Press Return to cancel if the household is missing.
5. Quit and reopen Dot. Start a new chat and ask **“Use Skylight Everyday to show me my household name and lists.”** Compare the answer with Skylight before making a change.

If you want Dot to help, paste this in the desktop app.

> Help me set up Skylight Everyday on this Mac from https://github.com/marcuscortez6-source/skylight-everyday. Check the Mac requirements and verify the release ZIP against its published SHA-256 before opening it. Explain the account access. Let me handle sign-in privately in Terminal. Stop if macOS blocks the launcher. After I restart, check the connection without changing my lists or tasks.

## Everyday requests

| Ask Dot | What happens |
| --- | --- |
| “Add coffee to my Grocery List.” | Dot adds it if missing or reopens a previously checked item. |
| “Check off coffee.” | Dot looks for one matching list item and checks it off. |
| “Mark my 9 am plant watering done for today.” | Dot targets today’s occurrence. For an up-for-grabs chore, say who completed it. |
| “Move Friday’s one-time package pickup to Saturday.” | Dot checks the original task and the new date before moving it. |

Dot checks the result after each change. If it cannot verify the result, check Skylight before trying again. Use Skylight for schedule changes to repeating or linked tasks. The connector has no tools for deleting entries, sending invitations or placing orders.

## Update or disconnect

For updates, download the latest release into a fresh folder. Open its launcher, choose **1**, and sign in again to replace the installed copy. There are no automatic updates.

To disconnect, open the launcher, choose **2**, confirm and restart Dot. This removes the local program, settings entry, session and Keychain item. Your household stays in Skylight. Removing local access does not revoke the session on Skylight’s servers.

## What the installer does

- Finds Node.js 22 or later, checking the desktop app’s bundled runtime first. The required packages are included. If no runtime is available, see [Node.js](https://nodejs.org/).
- Sends sign-in details to `app.ourskylight.com`. It stores an encrypted session under `~/.local/share/skylight-everyday` with a key in the Mac login Keychain. It does not save your password. Other software running under your Mac login could still use that session.
- Registers the local `skylight_everyday` server in Codex settings with write approvals enabled. It exposes six read operations and three operations that can make changes. Data Dot reads can appear in chat. Household members can see changes.

This project uses [skylight-mcp](https://github.com/chrischall/skylight-mcp). See [third-party notices](THIRD_PARTY_NOTICES.md) for the included libraries. With a local checkout and Node installed, run `node --test tests/*.test.mjs` for offline checks using a simulated household and Keychain.
