# Changelog

## 1.11.2 (doctor sees project deny rules)

Fixed
- `hallpass doctor` reports hallpass MCP tools denied in the current project's `.claude/settings.json` or `settings.local.json`, not only in your user settings, and names the file and the rules. A denied tool is never loaded, so it just looks missing; tool-pruning plugins write such rules. `hallpass approvals client` checks the project too.

## 1.11.1 (the 1-hour choice is offered)

Changed
- When a paused click or upload can be allowed for 1 hour, Claude now asks "just once, or for 1 hour?" in chat before the approval prompt. Before, the hour was used only if you asked for it yourself, so most people never saw it.

## 1.11.0 (fewer desktop dialogs, allow for 1 hour from Claude Code)

Added
- **Allow for 1 hour from Claude Code.** New MCP tool `hallpass_approve_hour`: say "allow it for an hour" and the prompt shows what the hour covers. Clicks: lesser risky ones on that site in that login (publish, submit, send, delete, remove, revoke, deactivate, pay and the like still ask every time). Uploads: that site. It counts only while `approvals client` is on.
- `hallpass_access` shows which client hallpass is talking to and whether it can ask you. The audit log records `why` the desktop dialog was used although you chose Claude Code.

Fixed
- With `approvals client` on, fewer actions fall back to the desktop dialog: an upload or click whose control hallpass cannot read (old ref, selector matching nothing) is now sent back to the agent, and nobody is asked. An upload selector matching several file inputs is confirmed in Claude Code, which says the first one gets the files. Uploads of more than eight files, or with long names, are confirmed in Claude Code with every file listed.

## 1.10.0 (approve from Claude Code, on the PC or the phone)

Added
- **`hallpass approvals client`: confirm risky clicks and uploads in Claude Code's own prompt** instead of a desktop dialog. With Remote Control on, the same prompt is on your phone. Off by default, set only by a person in a real terminal, signed like the access level, optional `--for 30d`; undo with `hallpass approvals native`. The action pauses, the prompt shows the button and site hallpass read from the page, and after your approval the page, the control and any files are checked again before the action runs once. A changed page, another browser command in between, or 20 minutes cancels it. New MCP tool `hallpass_approve`, offered only to Claude Code 2.1.246 or newer. Other AI tools and stored-login approvals keep the desktop dialog. **Read the trade-off in SECURITY.md first:** hallpass then relies on the app's word that you approved.
- `hallpass doctor`, `hallpass_access` and the audit log show where approvals are answered; `hallpass harden` also denies the setting and starting a second `hallpass mcp` from the agent's shell, and all its shell rules now cover PowerShell as well as Bash.
- With `approvals client` on, `hallpass do` run by Claude Code no longer opens a desktop dialog for a risky click or upload: nothing runs, and Claude is told to repeat it with the MCP tool, which can ask you in the app. Before, a project without the hallpass MCP server silently kept using the desktop dialog. Other shells are unchanged.
- `hallpass mcp-config --for claude` now adds the server for all your projects (`--scope user`), and `hallpass install --for claude` lists the remaining steps.
- The desktop dialog for a risky click or upload from Claude Code ends with a tip that you can approve in Claude Code or on your phone, and how to turn it on; `hallpass doctor` mentions it too. It stays off until you do.
- `hallpass doctor` and `hallpass approvals client` say so when approvals are set to Claude Code but it cannot ask: the MCP server is not set up for all projects, or user-level deny rules block its tools. `doctor` also reports an installed skill that is too old to know about these approvals.

Fixed
- **The MCP server starts when this repository is opened as a project in Claude Code.** `.mcp.json` used `${CLAUDE_PLUGIN_ROOT}`, which Claude Code sets only for installed plugins, so a checkout failed with "Connection closed". The plugin's server is now declared in `.claude-plugin/plugin.json`, and `.mcp.json` uses a path relative to the repository.
- The confirmation for an icon-only button shows the name its developer gave it ("trash btn-delete-user") instead of "(unlabelled control)".
- Invisible characters in a button's text no longer hide a risky word from the action gate ("Del" + zero-width space + "ete") or push it out of the text shown in the dialog.
- **The audit log no longer reports tampering when two hallpass commands write at the same moment.** Both entries used to follow the same earlier one, which broke the hash chain for good. Writers now take turns.
- `hallpass log --verify` and `hallpass doctor` check the whole log and list every break, instead of stopping at the first and missing anything later. A log that already has such a fork keeps showing it, described as what it is; nothing is rewritten.
- A setup test no longer fails when another test file creates a temp folder at the same moment.

## 1.9.0 (agent-browser 0.45)

Changed
- **agent-browser moves from the 0.41 line to 0.45** (`~0.45.0`). Checked on the real 0.45.0 binary: every command hallpass sends (`open`, `get url/text/attr`, `snapshot`, `eval --stdin`, `batch --bail`, `fill`, `click`, `press`, `upload`, `screenshot`, `session list`, `close`, `doctor --quick --offline`) answers with the same JSON shape as 0.41.2, including a typed value that starts with `-` through `batch`. All unit tests (131) and all real-Chrome suites (94: e2e, accounts, lanes, MCP, gate, upload, detect) pass on it.
- **The native binary now lives in a per-platform npm package** (`@agent-browser/cli-<os>-<arch>`, installed beside agent-browser since 0.43) instead of the package's own `bin/`. Hallpass looks there first, then in the old `bin/` layout, so an older copy that is still installed keeps working. A zero-byte leftover from a failed download is never picked. Without this change the upgrade would have reported "agent-browser not found".
- **Node 22 or newer** (was 20): agent-browser 0.45 requires it, and CI has only ever run Node 22. `hallpass doctor` checks for 22.
- The first-run install into `~/.hallpass/runtime` asks for `~0.45.0` (it asked for `~<line>.1`, which no 0.45 release satisfies), and an auto-installed copy there older than the tested line is replaced by `hallpass setup` (run it yourself, or the first `open` does it). The install is checked afterwards: a copy that does not run, or is older than 0.41, is an error instead of a silent "ready".
- **Older agent-browser keeps working:** 0.41 to 0.44 are reported by `hallpass doctor` as older than the tested line but are not refused. Only below 0.41 is refused (as the old floor was). A pinned file that does not answer `--version` (for example npm's `.bin` shim on Windows when the platform package was skipped) is no longer pinned, and `hallpass setup` repairs it. The "install by hand" advice now names `agent-browser@~0.45.0` instead of an untested latest.

Fixed (found by the upgrade review, same on 0.41 unless noted)
- **Login no longer fails on a readonly prefilled field.** agent-browser 0.44 refuses to fill a readonly input (0.41 silently overwrote it), so a password step that shows the account email in a readonly box stopped the whole batch and the password was never typed. The page probe now skips readonly inputs when looking for the username or one-time-code field.
- **The reason a login fill failed is reported.** The batch result carried the failure only per command, so the note read "did not apply: " with nothing after it; it now carries agent-browser's code and message.
- **`hallpass do ... get cdp-url` / the MCP `get` verb is refused.** `get cdp-url` returned the live DevTools websocket, which lets anyone holding it drive Chrome past the click gate, read-only mode, the password-read guard and upload vetting. Only `get text|html|value|attr|title|url|count|box|styles` are available to an agent.
- **`AGENT_BROWSER_*` variables that pick a browser, engine, profile, session or provider are no longer passed to agent-browser** (see SECURITY.md); 0.44 and 0.45 read more of them than 0.41 did.
- dependabot no longer proposes agent-browser minor or major bumps; moving to a new line is a deliberate change with a real-browser run.

- **`--lock-navigation` works again.** agent-browser refuses `--allowed-domains` together with `--profile`, which hallpass always passed, so every locked login failed with `browser_error` (also on 0.41.2). A locked login now runs in a fresh temporary browser with no profile folder (nothing persists after it closes), and every later command for it (`do`, MCP, status, logout) is built the same way so it is not relaunched. New e2e test: a normal locked login works, later commands keep the lock, navigating outside is refused.
- `open --new-tab` (and `--new-tab` on anything but `click`/`find`) is refused with a pointer to `tab new <url>`; agent-browser 0.44+ rejects it.
- A pin a person made with `doctor --repin` is no longer overwritten when its file goes missing; hallpass uses its own copy meanwhile and `doctor` says to re-pin.
- **Changed behaviour:** cloud browsers are now chosen with `"provider"` in `config.json` (`AGENT_BROWSER_PROVIDER` from the shell is dropped), and `HALLPASS_BROWSER` only picks the installed Chrome or Edge; any other executable goes in `config.json` `"browser"`. Both used to let a shell decide which browser receives typed secrets.
- Windows: `PROGRAMFILES` and `LOCALAPPDATA` no longer decide where the installed Chrome or Edge is looked for, so a shell cannot point the lookup at a fake browser.
- The browser executable and CA settings from the calling shell (`AGENT_BROWSER_EXECUTABLE_PATH`, `CA_CERT`, `USE_SYSTEM_CA`) are no longer passed on: a shell variable could name a fake browser (or add a rogue CA) that then sees typed secrets. The browser is hallpass's choice (`HALLPASS_BROWSER`, `config.json` `browser`, an installed Chrome or Edge).
- The `AGENT_BROWSER_*` filter is now an allowlist compared case-insensitively (Windows names are case-insensitive): `ARGS`, `EXTENSIONS`, `INIT_SCRIPTS`, `CONFIG`, `PLUGINS` and every other variable not listed in `src/ab.mjs` is dropped.

Supply chain (Socket score)
- **No install scripts and no runtime dependencies.** The `postinstall` hook (it ran `hallpass setup`) and its file are removed, and `agent-browser` moves from `dependencies` to `devDependencies` (tests only). `npm i -g hallpass-browser` now installs hallpass alone; agent-browser `~0.45.0` and Chrome are fetched on first use or by `hallpass setup`, into `~/.hallpass/runtime`, with `npm install --ignore-scripts --include=optional` so agent-browser's own install script never runs (its per-platform binary package comes through optional dependencies). Checked: that install gives a working 0.45.0 binary.
- **No PATH lookup unless a person asks.** Without our own copy, hallpass no longer scans `PATH` or the global npm folder (an agent's shell could have put a fake `agent-browser` first and had it pinned); it says `Run: hallpass setup`. `hallpass doctor --repin` (a person) can still choose one.
- Smaller: `config.json` is written atomically (a reader never sees half a file and drops the pins); a missing agent-browser is an ordinary failed command (so `logout --wipe` still wipes, and no temp folder leaks); the MCP `browser` tool shows that reason; a first-run install works from a Windows home folder with spaces and says so clearly when npm or the platform package is missing.
- hallpass's "own" agent-browser is now only a copy inside hallpass's own package folder (a development checkout) or the runtime folder. A copy that Node would find in a parent folder's `node_modules` is no longer trusted as ours (found in a clean-install check: a stray old one there was used and never upgraded).
- Upgrading: an older hallpass's bundled copy disappears with the upgrade; the first `open`/`login` (or `hallpass setup`) reinstalls into the runtime folder, and `hallpass doctor` says what is missing. If you pinned a binary yourself it is kept.

Added (use what the newer agent-browser offers)
- **Private namespace.** Hallpass's browsers run in a random per-install agent-browser namespace (`--namespace`, stored in `config.json`), so a plain `agent-browser --session hp-<name> ...` run by an agent cannot reach a logged-in hallpass browser; it starts its own empty one. Checked live: a namespaced session is absent from a plain `session list`. An attempt is made, once, when the namespace is first created, to close browsers started by an older hallpass (best effort: any that survive keep their profile folders locked until they idle out, up to 2 hours).
- **Login failures say why.** agent-browser 0.44+ returns a stable code for a refused fill; `fill_error` now explains `read_only` / `disabled` / `not_editable` (typed into nothing, a person may need to finish the step) and `ambiguous` (several matching fields) instead of always blaming an iframe.
- **`hallpass doctor` shows agent-browser's own warnings and failures** (from `agent-browser doctor --quick --offline`), leaving out checks about things hallpass does not use (its saved states, providers, recording).
- Page text for agents is cut by agent-browser itself at 120 000 characters (`AGENT_BROWSER_MAX_OUTPUT`, unless you set one); hallpass still cuts at 40 000 afterwards. Verified that it does not touch JSON results.

Looked at and deliberately not adopted: `--pin-tab` (only for sessions that share one Chrome over `--cdp`; hallpass starts a browser per session), `--action-policy` / `--confirm-actions` (a per-session policy would also gate hallpass's own `eval`/`fill`/`click` calls and duplicates the command allowlist and click gate), `--restore` (rejected together with `--allowed-domains`; profiles already persist logins), the `scrollintoview` retry stays (0.44's own scroll-and-settle does not change the "covered by" outcomes).

Behaviour of the new agent-browser that you may notice
- Unknown flags and a missing file for `upload` are now errors (`file_not_found`); hallpass already refused flags outside its allowlist and always passes absolute upload paths.
- `fill`, `type`, `check`, `select` refuse read-only, disabled or hidden targets with a stable code; a login fill on such a page reports "did not apply" as before.
- A ref taken before a full page load fails ("no longer loaded") instead of hitting another element; take a new snapshot after navigating.
- Snapshots carry short `hint="..."` text for controls with no accessible name.

Tests: `test/setup.test.mjs` covers both binary layouts, preference for the new one, empty files and nested installs; the pin and version-line tests moved to 0.45.

## 1.8.0 (parallel lanes: one login, several browsers at once)

Added
- **`hallpass open <url> --lane <id>` (MCP `lane`; also `hallpass login <name> --lane <id>`)**: a parallel browser for the SAME login. Before this, one login meant one session (`hp-<name>`) and one Chrome profile folder, so two tasks on one account (for example publishing two apps to Play Console) fought over the same browser and profile lock. A lane has its own session and profile folder, `<key>_l_<id>`, and every later call uses the returned `session`.
- A new lane **starts as a copy of the login's profile** (cookies and storage, minus Chrome's lock files and caches), so it is signed in from the first command. If the copy is not clean (the login was never made, or Chrome still holds the cookie file open, as it does on Windows while the main browser runs) the lane starts empty and the result says so (`lane_seeded: false`, `lane_note`): a stored credential then signs in by itself, otherwise the person signs in. Close the main browser first (`hallpass logout <name>`) to make the copy reliable.
- Same credential, same rules: the vault entry, expiry, use limits and approval dialogs are the credential's, shared by all lanes. A password rejected in a lane locks the login for every lane. The click-gate and upload "Allow for 1 hour" grants are per session, so each lane asks for its own.
- Lanes are throwaway: `hallpass logout <lane_key>` (MCP `hallpass_logout`) closes a lane and always removes its profile copy; the login it came from is untouched. `hallpass sessions` lists them as `kind: "lane"` with `lane_of`; `prune` clears forgotten ones. Lanes never appear as accounts, so they do not trigger `ambiguous_account`.
- Credential names ending in `_l_<id>` are reserved for lanes. Lane ids: lowercase letters, digits and `-`, max 16; the whole key must fit 63 characters.
- Tests: `test/lane.test.mjs` (keys, seeding, listing, cleanup) and `test/lane-e2e.test.mjs` (real Chrome: a stored credential still logs in with no lane, two lanes run beside it signed in from the copy, closing one leaves the rest alone; `npm run test:lanes`).

## 1.7.0 (optional anonymous fetch through Obscura)

Added
- **`hallpass fetch <url>` / MCP `hallpass_fetch`**: a light, anonymous, read-only way to read a public `https://` page through [Obscura](https://github.com/h4ckf0r0day/obscura) without starting Chrome. Formats: `markdown` (default), `text`, `links`, `html`. Output is capped, wrapped in per-call random untrusted-content markers, and flagged `suspected_block` / `suspected_empty` when the page wants a login, a bot check or a real browser (the agent is told to use `hallpass open`, never to work around it).
- **`hallpass obscura [--pin <path> | --unpin]`**: which Obscura binary may run. Pinning is terminal-only with a typed yes (like `doctor --repin`); there is no PATH or environment lookup. Without a pin, `fetch` answers `unavailable` (exit 3) and nothing else changes.
- Hard limits by construction: fixed argument list (no stealth, proxy, user-agent, eval, storage, screenshot, output file or private-network flag), minimal child environment, scratch working directory, never the vault, a profile or cookies. Every fetch is audited (origin + path only).
- Tests: `test/fetch.test.mjs` (argv, environment, markers and forged markers, caps, block/empty detection, failure and hang, audit, pin/unpin, CLI exit codes). Found and fixed on the way: a spawn that throws synchronously hit a not-yet-initialised timer.
- `ab.mjs` now exports `readCfg` / `writeCfg` so the Obscura pin shares `config.json` with the agent-browser pin without overwriting it.

- Checked against the real Obscura 0.2.7 (Windows x64 release): the fixed argument list works, public pages return clean text, 404s and DNS errors come back as `engine_error`. A short page that pairs a password prompt with sign-in wording (e.g. github.com/login) is now flagged `suspected_block`; a long docs page that merely mentions passwords is not.
- Measured honestly on one Windows machine: Obscura answers in about 0.7 s from cold, where a cold Chrome start took about 4.4 s. Once Chrome is already running it is as fast or faster (about 1.2 s per page, against 2 s and 7 s for Obscura on two heavier pages). So the gain is mainly the first read of a task and lower memory, not raw speed; Obscura's markdown also keeps page navigation text, so it returns more than Chrome's body text.

- **robots.txt is always obeyed** (`--obey-robots`, not switchable): a page the site disallows for automated readers comes back as `blocked_by_robots` with a note to tell the user, and no suggestion to fetch it another way. Checked against the real binary (`github.com/search` is blocked, `example.com` is not).
- **`hallpass doctor` checks Obscura**: not set up is fine (it is optional); a pin whose file is missing or that does not answer `--version` (for example Windows DLLs missing) is reported as a problem.

- Self-review fixes: the result field is now `requested_url` (Obscura does not report the final address after a redirect, so `url` would have overstated where the text came from). Verified with the real binary that its SSRF guard refuses 127.0.0.1, 169.254.169.254, 10.x, localhost, [::1] and a redirect to a private address.

Not changed: logins, the vault, the click gate and everything in `hallpass open` / `hallpass do` still use agent-browser and Chrome.

## 1.6.3 (fix: "Allow for 1 hour" was forgotten between commands)

Fixed
- **"Allow for 1 hour" asked again on every action.** The click-gate and upload 1-hour grants were kept in memory, but `hallpass do` (what agents and subagents use) is a new process per command, so the grant vanished immediately and every risky click and every image upload prompted again (one dialog per Play Console image replacement). Grants are now HMAC-signed files in the state directory (same scheme as sign-in grants), shared by every process, scoped to one session + origin for clicks and one origin for uploads, valid for 1 hour, and still audited (`allowed-grant`). A hand-edited or forged grant file is ignored. With no vault key yet, grants cannot be signed and fall back to in-process memory.
- The upload dialog no longer offers "Allow for 1 hour" when the page has no real origin (same rule the click dialog got in 1.6.2).
- Tests: `test/grants.test.mjs` (persists across a real child process, scope, expiry, tamper).

- **A `trusted` / `full` access setting that is not in force now says why.** When the setting has expired, or its signature cannot be verified from the running process (edited, another user, vault key unreachable), confirmations silently came back and it looked like the setting was ignored at random. The click and upload dialogs and the agent's "not approved" message now carry a one-line note ("your hallpass access trusted setting expired ... re-run it in your terminal").
- `hallpass access trusted "*.example.com"` now warns that a wildcard covers subdomains only, not `example.com` itself.
- Audit result: the only approval dialogs are the click gate, uploads and stored-login approval; all three honour `trusted`/`full`, read the signed setting on every call (so it holds across processes), and are covered by tests.

Note: a click grant and an upload grant are separate on purpose (an upload sends a file off your machine), so one image replacement can still show one click dialog and one upload dialog the first time; after you pick "Allow for 1 hour" on each, neither asks again for an hour.

## 1.6.2 (fix: 1-hour click grant needs a real origin)

Fixed
- The new "Allow for 1 hour" on the click dialog (1.6.1) fell back to the raw page URL as the grant key when the page had no parseable origin, so one grant could cover every such page in the session. A grant is now keyed by session and a real origin only; when there is none the button is not offered, an "hour" answer is not honoured and the person is asked every time. Found by the automated security review of 1.6.1. **1.6.1 is affected: use 1.6.2.**

## 1.6.1 (fix: genuine approvals reported as "denied")

Fixed
- **A missing approval is no longer reported as a refusal.** A dialog that timed out (you did not see it), could not be shown (no GUI) or failed to run all came back as "denied", so the agent gave up even when you would have said yes. The audit log of one real user showed denials spaced exactly 2 minutes apart: unseen dialogs hitting the 120 s timeout. Now `ask()` records why (`denied`, `timeout`, `no_ui`, `error`, with PowerShell's stderr), the audit log stores that reason, and the agent is told: only a real Deny means "do not retry"; a timeout means "tell the user a dialog is waiting and retry once". Sign-ins return `approval_timeout`, `approval_unavailable` or `approval_error` besides `approval_denied`.
- **Dialogs are harder to miss.** A desktop notification and a sound accompany every dialog, and the wait under MCP is 90 s (was 45 s; CLI stays 120 s).
- **A stray key can no longer answer a dialog.** No button holds keyboard focus (before, Deny did, so Enter/Space while typing elsewhere denied). Esc still denies; only a click answers.
- **Fewer needless prompts.** Opening an existing release ("Manage release 18"), the Play Console "Test and release" card and a CI run row ("release 4m 23s") no longer trigger the click gate. Publish, rollout, send for review and discard release still do.

Added
- **"Allow for 1 hour" on the click dialog**, for one site in one hallpass session, kept in memory only (never on disk) and audited as `allowed-grant`. It covers every risky click on that site until it expires, so use it deliberately.
- **Command hints for the agent.** When a dialog was not answered, blocked-action messages, the MCP instructions and `hallpass_access` now tell the agent it may give you the command to run in your own terminal (`hallpass access trusted <site> --for 30d`, undo `hallpass access ask`). The agent still cannot run it.
- **Delegation guidance.** A subagent cannot see your chat, so an approval you gave the main agent does not exist for it. The skill and MCP instructions say to copy the approval, scoped to the step, into the subagent's prompt; a subagent without one should report "needs user approval", not "denied".
- Tests: `test/approval-reasons.test.mjs` (reason codes, timeouts, classifier). The real-dialog tests now check that Enter/Space answer nothing.

Upgrading from 1.6.0: nothing to migrate. Scripts matching the old text "the user did not approve" should match "Not approved" instead.

## 1.6.0 (several accounts, watch mode, access levels, update notice)

Added
- **Update notice.** About once a day Hallpass asks the npm registry for the latest version number (anonymous, background, never blocks; off with `HALLPASS_NO_UPDATE_CHECK=1`, in CI and in tests). When a newer one exists, the next `open` result carries `update_available` (once per new version per day) so the agent asks you whether to update, `doctor` shows it, MCP `hallpass_version` and `hallpass update --check` let an agent look. `hallpass update` installs it only for you: real terminal, typed yes, and the right command for how it was installed (global npm, Claude Code plugin, Gemini extension, npx, git clone). Agents are told not to run it.
- **Access levels** (`hallpass access`): `ask` (default), `trusted <site>...` (no click/upload dialogs on the sites you list), `full` (everywhere; expires after 4 hours unless `--for` or `--forever`). Person-only (real terminal + typed yes); signed; expired, edited or unverifiable means `ask`. `--include-credentials` also waives the approval dialog of stored logins that ask each time (otherwise they keep asking); under `trusted` only when every origin the login may be typed on is a listed site. Never relaxed: secret redaction, origin pinning, blocked commands, upload vetting, read-only, `HALLPASS_UPLOAD=off`, expiry, use limits, lockouts, CAPTCHA hand-off. Waived dialogs are audited (`allowed-by-access`); `doctor` and every result show an active level; MCP `hallpass_access` lets the agent read (not change) it; `harden` fences the setting.
- **Multiple accounts per website, in both modes.** A site can now have any number of stored credentials *and* any number of saved browser logins (no password stored). `--as <x>` takes a credential name, a label for a saved login (`--as work`; a label hallpass has not seen starts a new, separate profile `site-<host>__work`), or `default` for the unlabelled login that already existed. Nothing changes for sites with a single login.
- **`hallpass accounts [<url>]`** and MCP **`hallpass_accounts`**: list every login for a site (or all sites): kind, `as` value, masked user, nickname, last used, locked state. Never a secret.
- **Never guess.** With several logins and no `--as`, `open` returns `ambiguous_account` with `candidates` and a `description` per account (replaces `ambiguous_credential`, which only covered stored credentials). The skill, MCP instructions, Gemini context and every installed rule file tell the agent to ask the user and repeat with `as`. MCP clients that support **elicitation** show the user a native picker instead (`account_chosen_by: "user"`); the answer must be one of the offered accounts. `HALLPASS_NO_ELICIT=1` turns this off.
- `add --label <text>`: a nickname shown when choosing. `request` / `hallpass_request_credential` accept a `label` (prefilled in the form, editable by the person), and with no `--name` pick the next free name (`play-google-com-2`), so a second account for a site no longer collides.
- Results include `account` (what to pass as `--as` to return to the same login) and, for a brand-new label, `new_account: true`. `hallpass sessions` shows `host` and `account` for saved logins.

- **Visible-window mode.** `--visible` (MCP `mode: "visible"`) shows the Chrome window so the user can watch, and still types a stored credential; `--headed` keeps its meaning (visible, the person signs in). `HALLPASS_WINDOW=visible|headless`, set by the person in the client's env, fixes the mode for every open and cannot be overridden by an agent. Switching an open account between modes was verified to relaunch the browser correctly.
- **`--new` to add an account.** A mistyped or invented `--as` is now `no_such_account` (listing the real ones) instead of silently starting a new empty saved login and opening a login window. `--as <label> --new` (MCP `new: true`) is how a second account is added.
- Expired credentials are flagged in `accounts`; a headless login wall no longer tells the agent to `resume` a window that was never opened.

Upgrading from 1.5.x (no data conversion)
- Stored credentials, saved sessions (`profiles/site-<host>`), state files and the audit log are read exactly as before; a credential saved by an older release simply has no nickname. A site with one login behaves as it always did.
- The saved login you made before this release stays the site's `default` login. Once a second account exists it is offered as "earlier saved login, no name yet", and **`hallpass name-login <url> <name>`** (MCP `hallpass_name_login`) names it in place, keeping the session. A credential an older release already called `default` keeps working and stays replaceable; importing an old export that contains a now-reserved name skips that entry instead of aborting the import.
- `hallpass doctor` now flags instruction files written by an older `hallpass install` that do not know about several accounts, and prints the command to refresh them.

Changed
- The name `default` is reserved for new credentials (like `site-*`).
- Tests: `test/accounts.test.mjs` (keys, listing, ambiguity, labels, reserved names, request) and `test/accounts-e2e.test.mjs` (two real Chrome profiles on one host stay separate; MCP elicitation picker, decline and forged answers).

## 1.5.1 (fix: opening any site with a dot in its host)

Fixed
- **`hallpass open https://example.com` failed on agent-browser 0.41.x** with `Invalid session name 'hp-site-example.com'`: 0.41 only accepts letters, digits, `-` and `_` in a session name, and hallpass named sessions after the host. Dots are now mapped to `_` when talking to agent-browser (the name the agent sees is unchanged). Found by installing 1.5.0 from the registry into a clean folder; the test suites only used `localhost`, which has no dot. A regression test now covers it. **1.5.0 is affected: upgrade.**

## 1.5.0 (activate, temp-folder uploads, click retry)

Changed
- The tested agent-browser line moves from 0.39.x to **0.41.x** (`~0.41.1`).
- Test fix: the setup tests imported a bare `C:/...` path, which Node rejects on Windows; they now use a `file://` URL.

Added
- **`activate <target> [Enter|Space]`**: focus a control and press a key, for pages where a pointer click returns success but does nothing (Play Console's sticky Save bar, dialog and wizard buttons). Gated like `click`; MCP guard and skill updated.
- **Uploads from the OS temp folder.** On Windows (and macOS) the fence around `%LOCALAPPDATA%` / `~/Library` also blocked the temp folder, so files an agent staged there (a scratch directory, a generated screenshot) were refused as "protected". The temp folder alone is now allowed; the rest of AppData / Library, the hallpass home and dot-folders stay fenced. Per-upload approval and the file-type and private-key checks are unchanged.
- A click, double click, check or uncheck that fails with "is covered by ..." now scrolls the target into view and retries once.

## 1.4.0 (end-to-end workflow audit: "publish my app to Play Console")

Fixed
- **An old pin kept an old agent-browser forever.** Users who had pinned a global agent-browser (0.27, the version that breaks on current Chrome) kept it after upgrading, and `doctor` called it fine. Hallpass's own copy now replaces an automatic pin (a pin the person made with `doctor --repin` is respected and flagged), `setup` installs 0.39.x for plugin installs that have no bundled copy, `doctor` flags older lines, and a binary without its execute bit is repaired.
- A failed first-run install (offline, proxy, disk) is reported to the agent as `not_installed` with the reason, instead of `setting_up` forever.
- **The action gate failed open on newer agent-browser releases**, and whenever a click target's label could not be read: a verbose lookup result pushed the real label ("Delete account") past a length cap, so the click was waved through. Labels are now read from the result's `text`/`value` field, and an unreadable target is treated as risky (the person is asked).
- **Fresh installs got a Chrome that agent-browser 0.27 cannot drive in a visible window** (Chrome 156 opens an extra New Tab and 0.27 attaches to that, so the login hand-off saw a blank page). The tested line moves to agent-browser 0.39.2, which handles it.
- **File uploads were impossible.** The `browser` tool and `hallpass do` blocked `upload`, so an agent could open Play Console and fill forms but never attach an `.aab` or store screenshots. `upload <selector> <files...>` now works (including hidden file inputs), with strict file vetting and a per-batch native approval (`HALLPASS_UPLOAD=ask|allow|off`).
- Text to type could be refused or mangled: release notes or descriptions beginning with `--`, or with a prefix such as `Data:` / `file:`, were rejected by the command guard, and a lone `--json` / `--headed` would have been eaten by the CLI's flag parser. Typed text is now exempt from the flag/URL checks and travels over stdin when it starts with `-`.
- The action gate missed "Send 7 changes for review" (Play Console's real label); and it interrupted routine, reversible clicks such as "Create new release". Both corrected.

Added
- **Zero-prerequisite install.** agent-browser is now a dependency (`~0.39.2`) and Chrome is fetched by an npm postinstall; if either is missing at run time (plugin installs never run npm) hallpass installs it itself: synchronously with progress in a terminal, in the background for the MCP server (`hallpass_open` answers `setting_up` meanwhile). `hallpass setup` runs it by hand, `hallpass doctor` checks Chrome, `HALLPASS_NO_AUTO_INSTALL=1` disables it. agent-browser is resolved from our own dependency / `~/.hallpass/runtime` before PATH, and musl Linux builds are found.
- `screenshot [--full] [name.png]` through the browser tool, written to a private folder (the agent picks a name, never a path).
- A Play Console publishing playbook in the skill, and instructions about uploads for MCP clients.
- `hallpass doctor` flags `HALLPASS_UPLOAD=allow`. Tests: `test/upload.test.mjs` (vetting, guard, real-browser upload, dashes, screenshot, gate labels).

## 1.3.0 (packaging for open source)

Added
- Renamed the npm package to **hallpass-browser** (command stays `hallpass`).
- Native packages: **Claude Code plugin + marketplace** (`.claude-plugin/`, `.mcp.json`, `skills/`), **Codex plugin** (`.codex-plugin/`, `.agents/plugins/marketplace.json`), **Gemini CLI extension** (`gemini-extension.json`, `GEMINI.md`). Claude's manifests pass `claude plugin validate`; the Codex and Gemini packages follow the official docs but could not be run (no CLIs available).
- `hallpass install --for antigravity` now installs a real skill into `~/.gemini/config/skills/` (and the CLI's skills dir if present); `antigravity-project` installs into `.agents/skills`. Locations confirmed against a working Antigravity IDE install.
- `hallpass mcp-config --for <tool> --npx` prints the `npx -y hallpass-browser mcp` form; the Antigravity entry now points at `~/.gemini/config/mcp_config.json`.
- `bin/hallpass` launcher so the command is on PATH when installed as a Claude Code plugin.
- MIT `LICENSE`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, vulnerability-reporting policy, issue/PR templates, Dependabot, and a release workflow with npm provenance (unrun).
- `hallpass doctor` notes when agent-browser is outside the tested release line.
- Packaging tests: manifest consistency, `claude plugin validate`, `npm pack` contents.

Changed
- `skill/` moved to `skills/` (the layout all three plugin systems expect).

## 1.2.1 (second audit)

Fixed
- Secrets were decrypted (and password managers called, approval asked, uses counted) on every `open`, even when a saved session made typing unnecessary. Now lazy: only at the moment a credential is typed.
- OS helper programs (PowerShell for the DPAPI key and every approval dialog, osascript, security, ...) were found via PATH, and the agent-browser binary could be redirected by `HALLPASS_AB_BIN` or PATH. Now absolute system paths; no override; agent-browser path pinned.
- An agent could run `remove`, `add --force` (clearing lockout/limits) and could not be stopped from replacing a credential. These now need a terminal.
- A typed password stayed readable in SPA fields after a rejected attempt (`get value`). Fields are cleared; the MCP tool refuses password reads.
- Approval dialog focus started on "Allow once": a stray Enter/Space approved. Focus now starts on Deny; Esc denies.
- The one-time credential form URL was returned to the agent. Withheld when a window can be opened; one pending form per origin; rate limit.
- Gate holes: icon-only buttons (judged by id/class), `find last|nth`, `press`/`dialog` in `all` mode.
- Names starting with `site-` collided with saved-session profiles; now reserved.
- `via` reported "vault" even when nothing was typed.

Added
- `hallpass doctor` reports audit-chain health, the pinned agent-browser, and warns about weakening env overrides; `doctor --repin`.

## 1.2.0

Added
- **Per-use approval** (`add --require-approval`): a native dialog only the person can answer before a stored login is used; no GUI means deny. Allow once / for 1 hour (HMAC-signed grants).
- **Credential policy**: `--expires`, `--max-uses`.
- **Just-in-time credential entry**: `hallpass request <url>` / MCP `hallpass_request_credential`. A one-time local form (loopback, token + Host/Origin/CSRF checks, strict CSP) where the person types the login; the agent never sees it.
- **Password-manager references**: `--password-ref op://... | bw:<id> | pass:<path>`, `--totp-ref`. Pointers stored, secrets fetched at login time. Registration is terminal-only.
- **Action gate**: irreversible-looking clicks (delete, publish, pay, submit, ...) need a native confirmation, via the MCP `browser` tool and `hallpass do`. `HALLPASS_GATE=off|risky|all`.
- **Read-only mode** for the MCP server (`HALLPASS_READONLY=1`).
- **Audit log** (`hallpass log`): hash-chained, tamper-evident, no secrets.
- **Desktop notification** when a window needs the person.
- `hallpass sessions` / `prune`, passphrase-encrypted `export` / `import` (terminal-only), `init`, opt-in file keystore (`HALLPASS_KEYSTORE=file`).
- Localised detection (es, de, fr, pt, it, nl) and a 28-page detection test corpus.
- CI workflow (Windows, macOS, Linux). Unrun; see the note at the top of the file.

Fixed
- Repeated bad-password attempts across separate commands (now `credential_locked` until a person intervenes).
- `alive()` launched a blank browser for closed sessions; `resume`/`status` could misreport.
- Lost master key silently orphaned existing entries.
- `www`-to-apex redirects triggered false "sent somewhere else" handoffs.
- Stray email fields on logged-in pages could receive the username.
- Page-controlled text capped and sanitised before reaching the model.

## 1.1.0
- MCP server, per-tool instruction installers, MCP config snippets. Renamed from "keyhole" to Hallpass.

## 1.0.0
- Sealed vault (DPAPI), origin pinning, TOTP, redaction, headless login with human hand-off, `open` for any site.
