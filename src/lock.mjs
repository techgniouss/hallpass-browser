// --lock-navigation: a login that may only ever visit its approved origins (agent-browser --allowed-domains).
// agent-browser refuses that flag together with --profile ("a fresh controllable browser context"), so a locked login runs in a fresh,
// temporary browser: nothing is kept in a profile folder, and every later command for the same session must be built the same way
// (a command with different launch settings would relaunch the browser and drop both the page and the lock).
import * as vault from './vault.mjs';
import { splitLane } from './accounts.mjs';

// "https://*.a.com" -> "*.a.com", "https://b.com:8443" -> "b.com" (agent-browser --allowed-domains syntax)
export const toDomain = (a) => (a.startsWith('https://*.') ? '*.' + a.slice('https://*.'.length).replace(/:\d+$/, '') : new URL(a).hostname);

/** The domains a login is locked to, or null when it is not a locked credential. `key` is a credential name or a lane key. */
export function lockedDomains(key) {
  try {
    const base = splitLane(key)?.base ?? key;
    if (!vault.exists(base)) return null;
    const m = vault.meta(base);
    return m.lockNavigation && Array.isArray(m.allowed) && m.allowed.length ? m.allowed.map(toDomain) : null;
  } catch { return null; }
}
