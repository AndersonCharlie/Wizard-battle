# User-reported items (to fold into the proposal → approve → implement)

## Wizard text / chat (bugs — high priority)
1. **Bubble overlaps & blocks other content** + hard to read. The `say()` bubble (state `bubble`,
   render near the dock) can cover screen content; improve placement/z-index/max-width and make the
   text more legible (contrast/size/background). It must not block interaction underneath.
2. **Chat history must include YOUR prompt** + the wizard should **remember chats & context**.
   Today the visible log `msgLog` (cap 8, render via `showLog`) stores only wizard `say()` text, not
   user prompts. LLM memory `transcript.current` (`bfm-chatmem`, cap ~16) holds both roles but isn't
   shown. Make the visible history show both user + wizard turns; ensure memory persists across
   sessions (raise/curate the cap sensibly, token-aware).
3. **Ledger (reference text box) is buggy/hard to close.** The log/history panel (`showLog` /
   `bfm-bubblex` dismiss) is difficult to close — fix close affordance (clear ✕ + Esc + click-away),
   no sticky state.
4. **Bubble re-appears repeatedly** (buggy). Likely the idle-banter `setInterval` (~150s) +
   `sayAmbient` triggers re-firing, or a re-render re-setting `bubble`. Find root cause and stop the
   unwanted re-appearance; ambient chatter should be gentle and dismissible.

## Side edits (for the subagent team)
5. **Focus mode notepad** — add a notepad in focus mode for extra thoughts/ideas tied to the task
   (persist per task, e.g. `item.focusNote` or a `bfm-focusnote-<id>` key; survives sessions).
6. **War room feels not useful / not clarifying** — make it genuinely strong: clear visual DATA
   (per-front load, overdue, momentum, priorities), smooth TRANSITIONS, and thought-provoking,
   clarifying INTERACTION. (Possibly real per-front AI takes / an "agent-team" council feel.)
7. **Fireball not fire-y enough; magic not magical enough** — upgrade the fx: the fireball
   (`addFx kind:"ball"` + the Wizard SVG flame fl1/fl2/femb) and magic (beams/conjure/boom/stars)
   should read as genuinely fiery & magical (layered gradients, embers, glow, trails) — still
   transform/opacity/filter, 60fps, reduced-motion safe.

8. **Knight names = a play on words on the front.** Every knight's name should ALWAYS be a pun
   based on its battlefront (e.g. "Lead Scraper" → a scraping pun; "Client Acquisition" → a closing
   pun). Default name on front creation = a themed play-on-words. Implementation: the wizard (LLM)
   sets a punny knightName when it creates a front (assistSystem rule); a deterministic themed
   pun-generator provides the default for manually-created fronts. User can still override (the
   set_knight / Manage-Fronts editing from the prior round stays).

All funnel into the curated proposal the user approves BEFORE any edits.
