<div align="center">

# 🛂 Hallpass Browser

**Give AI agents browser access. Keep credentials out of their context.**

The open-source authentication layer for AI browser agents.

Reuse authenticated sessions, optionally automate logins with an encrypted credential vault, and stay involved when human verification or sensitive-action approval is needed.

[![npm](https://img.shields.io/npm/v/hallpass-browser?color=cb3837&logo=npm)](https://www.npmjs.com/package/hallpass-browser)
[![Weekly npm downloads](https://raw.githubusercontent.com/techgniouss/hallpass-browser/npm-download-badges/docs/badges/weekly.svg)](https://www.npmjs.com/package/hallpass-browser)
[![Monthly npm downloads](https://raw.githubusercontent.com/techgniouss/hallpass-browser/npm-download-badges/docs/badges/monthly.svg)](https://www.npmjs.com/package/hallpass-browser)
[![Yearly npm downloads](https://raw.githubusercontent.com/techgniouss/hallpass-browser/npm-download-badges/docs/badges/yearly.svg)](https://www.npmjs.com/package/hallpass-browser)
[![CI](https://github.com/techgniouss/hallpass-browser/actions/workflows/ci.yml/badge.svg)](https://github.com/techgniouss/hallpass-browser/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/node/v/hallpass-browser?logo=node.js&logoColor=white)](package.json)
[![MCP](https://img.shields.io/badge/MCP-server-8A2BE2)](#per-tool-setup)

[Quick start](#quick-start) · [How it works](#how-it-works) · [Integrations](#per-tool-setup) · [Security](SECURITY.md) · [Roadmap](ROADMAP.md)

</div>

> **Beta · Not independently security-audited.** Hallpass reduces credential exposure through its supported interfaces. It is not an OS sandbox and cannot isolate secrets from an agent with unrestricted same-user code execution. Start with low-risk, least-privilege accounts. Read the [security model](SECURITY.md) before storing credentials.

## Why Hallpass?

AI agents can navigate websites, inspect dashboards and help manage releases. Authentication is often the missing piece.

Pasting passwords into prompts exposes secrets to the agent. Manually signing in every time a session expires interrupts automation. Sharing a browser session grants access to the account itself.

Hallpass bridges the authentication gap: sign in yourself once and reuse the session, or configure optional automatic sign-in. The agent works with an authenticated browser rather than needing your password in its prompt.

## Quick start

**Requires Node.js 22+.** Browser tooling and Chrome are fetched on first use, or right away with `hallpass setup` (approximately 150 MB for Chrome). Installing Hallpass itself runs no install scripts and pulls in no dependencies.

```bash
npm install -g hallpass-browser
hallpass doctor
hallpass init --yes
```

Ask your agent:

> Open my Supabase dashboard and tell me which projects are paused.

If a login is required, Hallpass can open a visible browser window for you. Sign in and tell your agent to resume. Subsequent requests can reuse the session while it remains valid.

**No stored password is required to get started.**

To try the MCP server directly in a compatible local client:

```bash
npx -y hallpass-browser mcp
```

See [per-tool setup](#per-tool-setup) for installation and client-specific configuration.

## How it works

<p align="center">
  <img src="docs/images/architecture.svg" alt="Hallpass Browser architecture: AI agents connect through CLI or MCP to Hallpass, which coordinates the optional encrypted vault, human approvals, audit logging and authenticated browser profiles." width="720" />
</p>

This diagram describes the supported workflow, not an OS-level isolation boundary.

1. The agent requests a website through Hallpass.
2. Hallpass reuses a valid saved session or attempts automatic sign-in, if a matching credential has been configured and the login flow is supported.
3. When manual authentication, CAPTCHA, passkeys or unsupported MFA are required, you complete them in the visible window.
4. The agent continues using the returned session. Under the default policy, recognized sensitive actions and uploads request human approval through Hallpass.

### What it looks like

```console
$ hallpass open https://play.google.com/console
{"status":"needs_human","reason":"login","name":"play-console", ...}

# Sign in in the visible window, then tell the agent to resume.

$ hallpass resume play-console
{"status":"logged_in","session":"hp-play-console","via":"human"}

$ hallpass do hp-play-console snapshot
```

Example output is abbreviated; use the account name and session identifier actually returned by Hallpass. Valid sessions can be reused without typing credentials again.

## Features

| Feature | What you get |
|---|---|
| **Persistent sessions** | Reuse saved browser profiles while their sessions remain valid; storing a password is optional. |
| **Encrypted vault** | AES-256-GCM encryption with OS-backed key protection when using a native keystore. |
| **Origin pinning** | Automatic credential entry is restricted to approved origins. |
| **Optional TOTP** | Generate authenticator codes for supported login flows without returning the seed to the agent. |
| **Human hand-off** | Complete manual login, CAPTCHA, passkeys and unsupported MFA yourself. Hallpass does not bypass bot protection. |
| **Sensitive-action approvals** | Native confirmations for recognized risky controls and, by default, vetted uploads. Optional: [approve in Claude Code or on your phone](#approve-from-claude-code-or-from-your-phone). |
| **Multiple accounts** | Separate browser profiles; ambiguous account selection requires a choice. |
| **Parallel lanes** | Separate browser sessions using copies of an account profile, subject to browser and site limits. |
| **Watch mode** | Work in headless mode or watch the agent in a visible browser. |
| **Credential policies** | Optional per-use approval, expiry, sign-in limits and lockout protection. |
| **Password manager references** | Optional references to 1Password, Bitwarden or pass instead of storing the password in the vault. |
| **Restricted interface** | Allowlisted browser commands, secret redaction and optional read-only MCP mode. |
| **Tamper-evident audit log** | Hash-chained records of Hallpass activity; not an immutable log. |
| **CLI and MCP** | Integrate with local AI agents and compatible MCP clients. |

## Security and limitations

Hallpass is designed to keep passwords and TOTP seeds out of normal agent prompts and supported command output. Its safeguards include origin checks, an encrypted vault, restricted browser commands, redaction and human approvals.

- **Not a sandbox:** unrestricted same-user shell or code execution can bypass protections, including by calling browser tooling directly.
- **Sessions are sensitive:** an authenticated session grants account access; browser profiles contain session cookies.
- **Approvals are heuristic:** the action gate detects common risky controls, not every dangerous operation. Reduced-approval access levels weaken this protection.
- **Platform maturity:** Windows is the most extensively tested platform. macOS and Linux native keystores and dialogs need further validation; CI uses the file keystore on those platforms.
- **Beta:** no independent security audit; avoid banking, root cloud accounts, registrars and other high-value credentials.

See [SECURITY.md](SECURITY.md) for the complete threat model, [safety controls](#safety-controls) and [known limits](#known-limits) before enabling unattended sign-in.

## AI agent integrations

Hallpass provides a JSON CLI and local MCP server, with plugin or configuration support for Claude Code, Codex, Gemini CLI, Google Antigravity, Cursor, Windsurf and VS Code / GitHub Copilot. Verification varies by client; the table below distinguishes tested integrations from documented configurations.

Browser-only chat clients such as ChatGPT and claude.ai are not currently supported.

<details>
<summary><b>Install details, plugin installs, and troubleshooting</b></summary>

Neither `npm i -g hallpass-browser` nor a plugin install fetches the browser tooling, so until `hallpass setup` has run, the first `hallpass open` (from a terminal) installs it with progress, and the first `hallpass_open` from an agent answers `setting_up` while it installs agent-browser and Chrome in the background, and works a minute later. `hallpass setup` does it by hand; `HALLPASS_NO_AUTO_INSTALL=1` turns all of it off. On a bare Linux box Chrome may need system libraries: `agent-browser install --with-deps` (Hallpass never runs apt for you).

From a clone instead: `npm link` in the repository folder.

</details>

### Per-tool setup

Each tool gets a *native* package where one exists. **"Checked"** says how far it has been verified.

| Tool | Install | What you get | Checked |
|---|---|---|---|
| **Claude Code** | `/plugin marketplace add techgniouss/hallpass-browser` then `/plugin install hallpass-browser@hallpass-browser` | skill + MCP server, bundled | manifests pass `claude plugin validate`; MCP server and skill tested |
| **OpenAI Codex** | `npm i -g hallpass-browser`, then `codex plugin marketplace add techgniouss/hallpass-browser` | skill + MCP server (`.codex-plugin/`, `.agents/plugins/marketplace.json`) | **written from the official docs; no Codex CLI was available to run it** |
| **Gemini CLI** | `gemini extensions install https://github.com/techgniouss/hallpass-browser` | skill + MCP server + context (`gemini-extension.json`) | **written from the official docs; not run.** Google says Antigravity CLI is replacing Gemini CLI for some users |
| **Google Antigravity** (IDE and CLI) | `hallpass install --for antigravity` and `hallpass mcp-config --for antigravity` | a real skill in `~/.gemini/config/skills/` and an MCP entry for `~/.gemini/config/mcp_config.json` | file locations and formats confirmed against a working Antigravity IDE install; the agent itself not run |
| **Cursor / Windsurf / VS Code + Copilot** | `hallpass install --for cursor` (etc.) and `hallpass mcp-config --for <tool>` | rule file + MCP entry | rule/config formats from docs; tools not run |
| **Anything else with a shell** | nothing extra: it is a CLI that prints JSON | | tested |
| **ChatGPT / claude.ai (web)** | not supported | they only reach *remote* connectors, and exposing a local browser controller to the internet is something Hallpass deliberately does not do | |

`hallpass install --for <claude|codex|gemini|antigravity|antigravity-project|cursor|windsurf|copilot|agents|all>` writes the instruction files (only inside a marked block or a file Hallpass owns). `hallpass mcp-config --for <tool> [--npx]` **prints** the MCP configuration for a client; it never edits your config files.

## Use it

```bash
hallpass open https://play.google.com/console      # the agent runs this; deep links are fine
```

| Situation | What happens |
|---|---|
| You logged in before (or the page needs no login) | opens headless on that site's saved profile; no credentials involved |
| Login wall, no stored credential | a visible Chrome window opens in auto mode; **you** complete the login and supported human verification; tell the agent; it runs `hallpass resume`. Hallpass never types for you. The profile keeps the session. |
| A stored credential matches the site | attempts automatic login on approved origins; supports TOTP when configured |

### Quick reads of public pages (optional)

For tasks that only need to **read** a public page (docs, a changelog, a status page), `hallpass fetch <url>` (MCP: `hallpass_fetch`) can skip starting Chrome. It needs a one-time opt-in and is deliberately narrow:

- **Anonymous and read-only.** Never logged in, no cookies, nothing typed or clicked, `https://` only. Anything behind a login still goes through `hallpass open`.
- **No evasion.** `robots.txt` is always obeyed (`blocked_by_robots`), and a login wall or bot check comes back as `suspected_block` so the agent hands over to you instead of working around it.
- **You choose the engine.** It uses [Obscura](https://github.com/h4ckf0r0day/obscura), a young third-party project, so some pages render differently from Chrome. Download the plain (not `-stealth`) build from its releases, then in your own terminal: `hallpass obscura --pin <path-to-obscura>` (undo: `hallpass obscura --unpin`). Until then `hallpass fetch` says `unavailable` and nothing changes.

It mainly helps the first read of a task (no browser start-up) and keeps memory use low; once Chrome is already running it is no faster.

### Watching the browser (window mode)

Say *"do it in a visible window"* or *"let me watch"* and the agent uses `--visible`. You can switch an open account between modes at any time.

| Flag (MCP `mode`) | Window | Who signs in |
|---|---|---|
| *(none)* `auto` | headless; a visible window opens only when you must act (login wall, CAPTCHA, MFA) | stored login, or you |
| `--visible` | **visible all the way**, so you can watch the agent work | stored login is typed for you; you act only if asked |
| `--headed` | visible | **you** (nothing is typed, even if a login is stored) |
| `--headless` | never | stored login; a login wall is just reported |

To make it a rule for everything, set `HALLPASS_WINDOW=visible` (or `headless`) in your MCP client's environment. An agent cannot override it.

### Several accounts on one site

Play Console with two Google logins, GitHub personal and work, two Supabase organisations: each login is kept separate, and **Hallpass never guesses between them**.

| You want | Do this |
|---|---|
| See what exists for a site | `hallpass accounts https://play.google.com/console` (MCP: `hallpass_accounts`). Lists stored credentials (name, masked user, nickname, locked or expired?) and saved browser logins (label, last used). Never a secret. `hallpass accounts` alone lists every site. |
| Use a specific one | `hallpass open <url> --as <name>` (MCP: `as`). `<name>` is a stored credential's name, or the label of a saved browser login. |
| Add a second account **without storing a password** | `hallpass open <url> --as work --new`: starts a new, empty saved login; you sign in once in the window, and `--as work` can reuse the valid session afterwards. `--new` is required so a mistyped name is an error, not a surprise new account. Accounts are separate browser profiles, to keep their saved sessions separate. |
| Add a second **hands-free** account | `hallpass add play-alt --url <login-url> --label "Alt developer account"`, or let the agent run `hallpass request <login-url> --name play-alt` (without `--name`, a free name such as `play-google-com-2` is chosen and you can type a nickname in the form). |
| The login you already had | nothing to migrate: it keeps working, and it is `--as default`. While it is the only login for a site, `open` uses it exactly as before. Once the site has a second account, Hallpass lists it as an "earlier saved login with no name yet" and the agent asks you whose it is. Name it once with `hallpass name-login <url> <name>` (MCP: `hallpass_name_login`); your saved session moves with it, no sign-in needed. |

If a site has more than one login and the agent does not say which, `open` stops with `reason: "ambiguous_account"` and the list of choices, and the agent must **ask you**. In an MCP client that supports *elicitation* (a native picker), Hallpass shows you the choice directly. Any other agent (Claude Code, Codex, Gemini CLI, Cursor, ...) is told by its instructions to ask you in chat and then repeat the call with `--as <your choice>`. The same flow works from a plain shell.

### Parallel work on one account (lanes)

One login is one browser. To run two tasks on the same account at once (for example publishing two apps), give each its own lane: `hallpass open <url> --lane app2` (MCP: `lane`). A lane is a separate browser with its own copy of the login, so it can reuse a valid copied session without sharing one live Chrome profile. The credential, its approvals and its limits are shared; a password rejected in any lane locks the login for all. Use the returned `session` for every later command, and finish with `hallpass logout <lane_key>`: closing a lane deletes its copy and leaves the login alone. If the login's own browser is still open on Windows, Chrome may hold its cookie file and the lane starts signed out (the result says `lane_seeded: false`); a stored credential signs in by itself, otherwise close the main browser first (`hallpass logout <name>`) and open the lane again. Two lanes acting on the same app at the same time still conflict; different apps are fine.

**Upgrading from an earlier release:** stored credentials, saved sessions and the audit log are read as they are; there is no conversion step. After upgrading, run `hallpass doctor`: it tells you if the instruction files an earlier `hallpass install` wrote (Codex, Gemini, the Claude skill) need `hallpass install --for <tool>` again, so your agent knows how to ask which account. Plugin installs update on their own.

### How much it asks you (access levels)

By default Hallpass requests approval for recognized risky actions: a native dialog for Delete / Publish / Pay / Submit-type clicks, for file uploads, and for stored logins you marked "ask each time". That is the right default. The click dialog also offers **Allow for 1 hour** (one site, one session, in memory only), and a dialog that times out is reported to the agent as "not seen", not as a refusal. When you are doing a lot of trusted work, you can turn the dialogs down, **from your own terminal only** (an agent cannot):

| Level | What changes | Command |
|---|---|---|
| `ask` (default) | every confirmation applies | `hallpass access ask` |
| `trusted` | no click or upload dialogs **on the sites you list**; everything else still asks. This is the one most people want. | `hallpass access trusted play.google.com "*.supabase.com"` |
| `full` | no click or upload dialogs anywhere. Expires after **4 hours** unless you choose a time (`--for 8h`) or `--forever`. | `hallpass access full` |

Add `--include-credentials` to also skip the approval dialog of stored logins that ask each time (they keep asking otherwise: you chose that for that specific login). Under `trusted` this only applies to a login whose every approved origin (its login page and any SSO hop) is on your list; the page an agent asks to open does not count, because a trusted site can redirect anywhere. `hallpass access` shows what is on and when it ends; `hallpass doctor` flags it; results to the agent carry `"access": "trusted"` so nothing is hidden; every skipped dialog is recorded in `hallpass log`.

**Never switched off by any level:** supported interfaces continue to block direct secret readback and apply redaction; a login is typed only on its pinned origin; `eval`, cookies, network and `file://` stay blocked; uploads still refuse private keys, config folders and unknown file types; adding, removing and exporting logins still needs you at a terminal; a rejected password still locks that login; expiry and use limits still apply; CAPTCHAs still come to you; `HALLPASS_READONLY=1` and `HALLPASS_UPLOAD=off` still restrict the agent.

The setting is signed with a key derived from your vault key, so editing the file by hand does nothing, and an expired or damaged one means "ask". Note what it does and does not give you: it removes the pop-ups, which are an important defence against a web page tricking the agent into clicking "Delete account". `trusted` limits that to sites you named; prefer it, and prefer a time limit. See [SECURITY.md](SECURITY.md).

### Approve from Claude Code, or from your phone

By default the confirmation is a dialog on the computer Hallpass runs on. If you use Claude Code, you can have it ask you there instead. Setup, in your own terminal:

```bash
npm i -g hallpass-browser
hallpass install --for claude        # the skill (skip this and the next step if you use the Claude Code plugin)
hallpass mcp-config --for claude     # prints one "claude mcp add ..." command: run it, it connects all your projects
hallpass approvals client            # add --for 30d for a time limit; undo: hallpass approvals native
hallpass doctor                      # says so if Claude Code cannot ask you yet
```

If hallpass tools go missing in one project, run `hallpass doctor` from that project's folder: it reports `deny` rules in the project's or your user Claude Code settings that hide them (tool-pruning plugins write such rules).

Then restart open Claude Code sessions, and turn on Remote Control if you want the prompt on your phone.

A risky click or upload then pauses, and Claude Code shows its own permission prompt with the button and the site, for example `click: delete account` on `https://example.com/settings`, and which saved login's session it is. With [Remote Control](https://code.claude.com/docs/en/remote-control) on, the prompt is also on your phone. After you allow it, Hallpass checks that the page, the button and the files are still the same and runs the action once.

- **Needs** Claude Code 2.1.246 or newer. Approving by phone also needs Remote Control, which does not work with an API key or when `ANTHROPIC_BASE_URL` points to a proxy; the prompt then appears only on the computer.
- **Only the hallpass MCP server can ask in Claude Code,** so it must be connected in every project where you use Hallpass. `hallpass do` cannot ask in Claude Code, so when Claude Code runs it for a risky action, nothing runs, no dialog opens, and Claude is told to use the MCP tool.
- **Unchanged:** other AI tools (Codex, Gemini CLI, Cursor, ...), `hallpass do` from any other shell, keystrokes, drags and stored-login approvals still use the desktop dialog. The Claude Code prompt itself only has Allow and Deny, so when something qualifies for an hour Claude first asks in chat "just once, or for 1 hour?"; for an hour it uses a second tool (`hallpass_approve_hour`) whose prompt says what the hour covers. Clicks that publish, submit, send, delete, remove, revoke, deactivate or pay are never covered by it. Turning the setting off ends the hour.
- **The trade-off:** Hallpass then relies on the app's word that you approved. An agent that can run shell commands could pretend to be the app, which it cannot do with the desktop dialog. Keep the default if that matters to you, and merge the rules from `hallpass harden` if you turn this on. See [SECURITY.md](SECURITY.md).

### Add a credential (optional, for hands-free logins)

- **Let the agent ask, you type:** the agent runs `hallpass request <login-url>` (MCP: `hallpass_request_credential`). A one-time form opens in *your* browser; you type the login; the secret is not returned through the supported credential-request interface.
- **Or in your own terminal:** `hallpass add supabase --url https://supabase.com/dashboard/sign-in --origin "https://*.supabase.com" --success-url "https://supabase.com/dashboard/**"`
- **From a password manager:** `--password-ref op://Vault/Item/password` (also `bw:<id>`, `pass:<path>`): Hallpass stores a pointer and fetches the secret at login.

### Updates

Hallpass tells you when a newer version is published, and lets you decide.

- About once a day it quietly asks the npm registry for the latest version number (one anonymous request, see the FAQ for exactly what is sent). It never slows a command down: it runs in a background process.
- When a newer version exists, your agent's next `open` result includes `update_available`, and the agent tells you once and asks whether you want to update. `hallpass doctor` shows it too.
- **Updating is yours to do, from your own terminal:** `hallpass update` shows what is new and, for a global npm install, asks `Type yes to update now` before running `npm install -g hallpass-browser@latest`. For other installs it prints the right command (Claude Code plugin, Gemini extension, `npx`, a git clone). An agent can look (`hallpass update --check`, MCP `hallpass_version`) but cannot install anything.
- Restart your AI tool afterwards so it starts the new version. Turn the check off with `HALLPASS_NO_UPDATE_CHECK=1` (it is also off in CI).

## How it compares

| Approach | Password exposure | When a session expires | Human verification | Sensitive-action approvals |
|---|---|---|---|---|
| Password in a prompt | Exposed in agent context | Can attempt another login | Depends on tooling | Depends on tooling |
| Reuse a browser profile or exported cookies | Password not required; session remains sensitive | Sign in again | Manual | Depends on tooling |
| Script using environment credentials | Available to the process holding them | Script can attempt another login | Depends on implementation | Depends on implementation |
| **Hallpass** | No password in prompts or normal supported output | Reauthenticate manually or attempt supported vault-based login | Human hand-off | Native confirmation for recognized risky controls by default |

Hallpass's restrictions apply to its supported interfaces, not arbitrary shell commands. See [SECURITY.md](SECURITY.md).

## Safety controls

| Control | What it does | How to turn it on |
|---|---|---|
| Per-use approval | Native dialog (Allow once / 1 hour / Deny), no button has keyboard focus so a stray key answers nothing; no desktop = not approved | `add --require-approval` (or tick it in the request form) |
| Credential limits | Expiry and sign-in count | `--expires 30d`, `--max-uses 5` |
| Lockout protection | After a rejected password, automatic login stops until a person fixes it | always on; `hallpass unlock <name>` / `add --force` |
| Action gate | Recognized Delete / Publish / Pay / Submit-type clicks request native confirmation under the default policy | default for the MCP `browser` tool and `hallpass do`; loosen it deliberately with [access levels](#how-much-it-asks-you-access-levels), or [answer in Claude Code](#approve-from-claude-code-or-from-your-phone) |
| Upload approval | Each file upload is vetted (types, no keys or config folders) and confirmed | default; `HALLPASS_UPLOAD=off` disables uploads |
| Read-only server | Observation only | `HALLPASS_READONLY=1` in the MCP client config |
| Several accounts | Never guesses which login to use; saved logins are separate browser profiles | automatic; see [Several accounts](#several-accounts-on-one-site) |
| Parallel lanes | A lane has its own session and a throwaway copy of the login's profile; the credential, approvals and use limits are shared, and a rejected password in any lane locks the login | `--lane <id>`; see [Parallel work](#parallel-work-on-one-account-lanes) |
| Audit log | Hash-chained record of activity through Hallpass, including dialogs skipped under access levels; not immutable. `--verify` lists every break; one described as two entries following the same earlier one usually comes from commands running at once before 1.10.0 | `hallpass log`, `hallpass log --verify` |
| Password readback guard | Typed secrets are cleared after typing; the MCP tool refuses to read password fields | always on |
| Backup / move machines | Passphrase-encrypted export/import | `hallpass export file` / `import file` (terminal only) |

| An agent can | Only a person (real terminal / native dialog) can |
|---|---|
| `open`, `resume`, `login`, `status`, `logout`, `sessions`, `prune`, `log`, `accounts`, read `access` | `add --force` (replace), `remove`, `unlock`, `export`, `import`, `doctor --repin` |
| `request` a new login (a person types it into a form), `add` a brand-new one via stdin | register a password-manager reference, approve a sign-in, confirm a risky click |
| use a stored login through the supported interface, name an unnamed saved login the user told it to | export stored credentials via a passphrase-encrypted backup, **loosen the access level** (`access trusted` / `full`), move approvals into Claude Code (`approvals client`) |
| turn dialogs back on (`hallpass access ask`, `hallpass approvals native`) | |

Housekeeping: `hallpass sessions`, `hallpass prune --older-than 30d`, `hallpass init`, `hallpass doctor`. Containers/CI without an OS keyring can opt in to `HALLPASS_KEYSTORE=file` (weaker: protects only against other OS users). Cloud browsers (untested here): put `"provider": "<agent-browser provider name>"` in `~/.hallpass/config.json` and set that provider's own API key variable; credentials are still resolved locally, but are typed into the remote browser. The `AGENT_BROWSER_PROVIDER` variable is no longer read. To use a browser other than the installed Chrome or Edge, set `"browser": "<path>"` in the same file (`HALLPASS_BROWSER` only picks `chrome` or `edge`).

### Settings reference

| Setting | Where | Meaning |
|---|---|---|
| `hallpass access ask \| trusted <site>... \| full` | your terminal | how many confirmation dialogs you want (see above) |
| `hallpass approvals native \| client` | your terminal | where you answer them: desktop dialog (default) or Claude Code |
| `HALLPASS_WINDOW=visible\|headless` | MCP client env | fix the window mode for every open; the agent cannot override it |
| `HALLPASS_READONLY=1` | MCP client env | the agent can look but not change anything |
| `HALLPASS_UPLOAD=ask\|allow\|off` | MCP client env | upload dialogs; `off` disables uploads (`allow` is older than access levels: prefer `hallpass access trusted`) |
| `HALLPASS_GATE=risky\|all\|off` | MCP client env | which clicks count as risky (`off` is older than access levels: prefer `hallpass access`) |
| `HALLPASS_NO_UI=1` | env | no dialogs at all: every confirmation is denied (CI, servers) |
| `HALLPASS_NO_ELICIT=1` | env | never show the account picker; the agent asks in chat instead |
| `HALLPASS_NO_UPDATE_CHECK=1` | env | no daily check for a newer version (also off in CI) |
| `HALLPASS_HOME`, `HALLPASS_KEYSTORE=file`, `HALLPASS_NO_AUTO_INSTALL=1` | env | data folder, file keystore, no automatic browser install |

> Environment variables are set by whoever launches the command. In an MCP client config that is you. In a plain shell an agent can set them on its own command line, so use them as defaults you control, not as a guarantee against a hostile shell agent. `hallpass doctor` flags the ones that weaken a protection.

## FAQ

**Can the agent read the password out of the page?** Hallpass clears typed values after entry and its MCP interface refuses password-field readback. An unrestricted shell agent can bypass these controls by calling browser tooling directly or executing code as the same OS user. Hallpass is not a security boundary against that agent. See [SECURITY.md](SECURITY.md).

**Does it solve CAPTCHAs?** No, on purpose. It hands them to you in a visible window.

**Does it send my data anywhere?** The vault, local profiles and audit log live on your machine by default. Websites receive normal browser requests, and page content may be returned to your AI client. Browser installation, optional cloud browsers and password-manager integrations may involve external services. Hallpass also performs an anonymous update check: at most once a day, a plain GET of `https://registry.npmjs.org/hallpass-browser/latest` (the public latest-version number). It sends no identifier, no version, no account or machine information; npm sees what any download sees, your IP address. Turn it off with `HALLPASS_NO_UPDATE_CHECK=1`.

**Do I have to store credentials?** No. The default is that *you* log in once in a visible window and the profile keeps the session.

**Can I stop it asking for confirmation every time?** Yes, deliberately: `hallpass access trusted <site>` turns the click and upload dialogs off on the sites you name, `hallpass access full` everywhere (for 4 hours unless you say otherwise). Only you can do it, from a terminal. The access level itself does not disable origin pinning, supported-interface redaction, blocked commands or upload vetting. See [How much it asks you](#how-much-it-asks-you-access-levels).

**I have two accounts on one site. Which one does the agent use?** It asks you which one, then uses `hallpass open <url> --as <name>`. See [Several accounts](#several-accounts-on-one-site).

**Can two tasks use the same account at the same time?** Yes: give each its own lane, `hallpass open <url> --as <name> --lane <id>`. See [Parallel work](#parallel-work-on-one-account-lanes).

**Which sites work?** Hallpass uses Chrome, but automatic login is not universal. Sign-in detection is heuristic (a 28-page structural test corpus in seven languages), and unsupported or misdetected flows may require manual sign-in. See [known limits](#known-limits).

## Development and tests

```bash
git clone https://github.com/techgniouss/hallpass-browser && cd hallpass-browser
npm install
npm test              # no browser: crypto/vault, TOTP (RFC 6238), origins, redaction, policy, audit chain, references, credential form, export/import, trust, packaging
npm run test:browser  # real Chrome: logins, hand-offs, MCP server, action gate, 28-page detection corpus (opens a visible window or two)
npm run test:lanes    # real Chrome: a stored credential plus two parallel lanes (also part of test:browser)
npm run test:dialog   # Windows: the real native approval dialog, answered by clicks and keypresses
npm run test:all
```

Everything runs against local mock sites. The detection corpus is structural re-creations of common sign-in pages, not copies of real sites, so it measures regressions, not real-world accuracy. CI runs the unit and browser suites on Linux, Windows and macOS.

## Known limits

- **Windows** is the most exercised platform. macOS and Linux pass CI, but CI uses the file keystore there; the real Keychain (macOS) and libsecret (Linux) paths and the zenity/osascript dialogs have not been run by hand.
- **agent-browser compatibility:** tested against 0.45.x (0.41 to 0.44 still work: `hallpass doctor` notes them and `hallpass setup` moves an auto-installed copy to the tested line; below 0.41 is refused, and 0.27.x also needs a Chrome older than about 155: its headed window loses the page on newer Chrome). Other releases may change output formats; `hallpass doctor` tells you which version you have.
- Logins inside **iframes or shadow DOM** are not auto-filled (the page still reads as a login wall, so a person is asked). Sites needing extra fields (e.g. AWS IAM account ID) need a site recipe (not built, see [ROADMAP](ROADMAP.md)).
- **Passkeys/WebAuthn** can be used by *you* in the hand-off window, but Hallpass cannot store or replay them. Reading **email/SMS codes** and a **separate-user broker** are not built.
- **Access levels remove the pop-ups, which are the main defence against a web page that tries to make the agent click "Delete"**. Use `trusted` with named sites and a time limit rather than `full --forever`. The gate reduces prompt-injection risk for recognized actions but does not stop a hostile process running as you: a shell agent can still call `agent-browser` directly.
- The **action gate** is a heuristic on labels: it catches common dangerous buttons, not every one, and a shell agent can bypass it by calling `agent-browser` directly.
- `www.example.com` and `example.com` keep separate saved logins (they always have), and a local dev server on any port shares one saved login per hostname; use labels to tell accounts apart.
- A **lane** starts as a copy of the login's browser files. On Windows, Chrome holds its cookie file while the main browser is open, so the copy can fail and the lane starts signed out (the result says `lane_seeded: false`); close the main browser first. Two lanes acting on the same app at once still conflict, and a site that limits concurrent sessions per account may sign one out.
- Vaults are bound to one OS account; move machines with `export` / `import`.

## Contributing

Issues and pull requests are welcome, especially: **security review and hardening**, **macOS and Linux testing**, **site recipes**, and **more sign-in detection fixtures**. Start with [CONTRIBUTING.md](CONTRIBUTING.md) and the [ROADMAP](ROADMAP.md); look for issues labelled `good first issue`. Please report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).

If Hallpass helps your agent work without passwords in its prompts, consider starring the repository. Feedback and reproducible issues help improve the project.

[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) · [CHANGELOG.md](CHANGELOG.md) · MIT licensed ([LICENSE](LICENSE)).

Thanks to [agent-browser](https://github.com/vercel-labs/agent-browser) (browser control) and, optionally, [Obscura](https://github.com/h4ckf0r0day/obscura) (quick public reads).

Use it only on accounts you own and where automation is permitted by the site's terms. Hallpass does not solve CAPTCHAs or bypass bot protection: it hands them to you.
