# Approving risky actions in the AI client (phone or PC)

Status: approved in outline by the maintainer, who asked for it to be built without a further review round.

## Why

Risky clicks and uploads are confirmed in a native dialog on the PC. A person who is steering Claude from their phone cannot see
or answer it, so the action times out. They should be able to approve it where they are already talking to the agent.

## Goals

- A risky click or upload can be approved in Claude Code's own permission prompt, which Remote Control also shows on the phone.
- The person sees the real button and site, as read from the page by hallpass, not as described by the agent.
- One approval runs one action, once, and only if the page still shows the same thing.
- Confirmations work as before for anyone who does not turn it on. (Claude Code does see one more tool, and a hint after a timeout.)

## Non-goals

- Stored-login approvals (`--require-approval`), `hallpass do` in a shell, and the "Allow for 1 hour" choice: all stay native. (Changed
  2026-12-25: with the setting on, `hallpass do` run by Claude Code opens no dialog; it sends the agent to the MCP tool.)
- Codex and other clients: no documented way to force a person to answer there, so they keep the native dialog until tested.
- A push service of our own (Telegram, ntfy).

Failure this must not have: an action running because the agent, a rule or a mode approved it instead of the person.

## What was tested first

A throwaway MCP server, Claude Code 2.1.357, auto mode, Claude for Android over Remote Control:

- A tool marked `_meta["anthropic/requiresUserInteraction"]: true` prompted in auto mode, showed its arguments on the phone, and
  ran only after Allow.
- An MCP elicitation form also reached the phone.
- Remote Control does not work with an API key, or when `ANTHROPIC_BASE_URL` points at a proxy. The prompt then shows only on the PC.
- Not tested: Deny from the phone, push on a locked phone, Codex.

## Approaches

| | How | Trade-off |
|---|---|---|
| **A. Separate approve tool (chosen)** | The click pauses and returns an id; the agent calls `hallpass_approve`; the client must ask the person before that call reaches hallpass | Claude Code prompts in every mode and ignores allow rules. Two calls instead of one. |
| B. Elicitation form | hallpass asks through the client's form | Simpler for the agent, but a client hook may answer with no person involved |
| C. Own push channel | hallpass messages the phone | Any client, but a third party, pairing and secrets |

## Design

**Setting.** `hallpass approvals client [--for 30d]` (real terminal and a typed yes), `hallpass approvals native` (anyone: it only
tightens), `hallpass approvals` (show). Stored in `approvals.json`, signed like the access level with its own key label. Missing,
edited, expired or unverifiable means native.

**Which clients.** `clientInfo.name` is `claude-code` and the version is at least 2.1.246, the release that removed the ineffective
"don't ask again" choice from these prompts. An older version could ignore the flag, so it gets the native dialog.

**Pause.** When the gate or the upload check would open a dialog, and the setting and client allow it, hallpass remembers the action
in memory and returns `PAUSED` with `id`, `action`, `site` and `session` (which login). It uses the native dialog instead when it cannot say plainly what
would be approved: keystrokes, drags, an unreadable or unlabelled control, an unreadable page address, or more files than the
prompt can list. The button's text is shown whole, without hidden characters; if that is too long, or the command has a part the
prompt cannot express, it is the native dialog again. A selector matching several controls, and `find text|role|last|nth`, are sent back to the agent with "use the control's ref", because the
prompt could not say which control is meant.

**Approve.** `hallpass_approve {id, action, site, session}` must repeat the text exactly, because those arguments are what the person saw.
The entry is removed on first use whatever the result. Then the whole command goes through every check again (guard, read-only,
upload vetting) and the target is read again. It runs only if these are unchanged: the full page address, the control's text and
its id/name/test id, or the file input and the files' real paths, sizes and times. `class` is left out because hover and focus change it.

**Cancelled when.** 20 minutes pass; the server restarts; or this server runs any other `browser` command in that session, or a login is opened,
resumed, named or closed. The last rule matters because a new snapshot can make `@e3` mean a different "Delete" button.
A command from another process (`hallpass do`, a second client) cannot cancel it; the second check is the protection there.

**Changed 2026-12-31.** With the setting on, a control or file input hallpass cannot read is sent back to the agent
instead of opening a desktop dialog; an upload selector matching several inputs is asked in the client, saying the first gets the files. Upload prompts name every file (up to 1500 characters). "Allow for 1 hour" is offered through a
second tool, `hallpass_approve_hour`, whose `covers` argument states the scope; publish, submit, send, delete, remove, revoke, deactivate
and payment clicks are never covered. Since 1.11.1 the agent asks "just once, or for 1 hour?" in chat the first time something qualifies; that answer approves nothing by itself. Changing the setting ends any such hour. This replaces "stays native" for the 1-hour choice under Non-goals.

**Order.** Waivers the person already gave (`hallpass access`, a live 1-hour grant) are honoured first, so nothing new is asked.

**Audit.** `asked-client`, `allowed-client`, `refused-changed`, `not-asked`. A Deny happens inside the client and never reaches hallpass, so the
log shows a request with no matching `allowed-client`.

## Known limits (also in SECURITY.md)

- Hallpass trusts the client's word that a person approved. An agent that can run shell commands could start its own
  `hallpass mcp`, claim to be Claude Code and approve itself. The native dialog does not have this weakness. This is why the
  setting is off by default, needs a terminal, and why `hallpass harden` denies `hallpass mcp` in the agent's shell.
- Two controls with the same text ("Delete" on every row) look the same in the prompt and in the second check. The native dialog has
  the same limit; here more time can pass before the click.
- Not confirmed: whether a `PermissionRequest` hook in the person's Claude Code settings can answer this prompt for them.
- Programs built on the Agent SDK answer permission prompts with their own code and may not show them to anyone.

## Left to the builder

Wording, file layout and test structure, following the existing modules.
