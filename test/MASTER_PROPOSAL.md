# Battle Front Manager — Master Proposal (merged; awaiting your approval before edits)

Sources merged: 5-round creative review (`CREATIVE_REVIEW_FINAL.json`), boring-functions motion
audit (`MOTION_AUDIT.md`), wizard-fixes batch (`WIZARD_FIXES_SPEC.json`). De-duplicated, tiered,
in safe serial order. Everything is transform/opacity/filter-only, reduced-motion-safe, backward
compatible, and will be implemented one item at a time behind the green `npm test` gate with the
debugger/cleaner active.

## TIER 1 — MUST (your reported bugs + foundations + trust)
- **W1 — Wizard bubble stops blocking/overlapping content + easier to read.** Root cause: no
  `pointer-events:none`, z-index 95 over the board. → non-blocking, narrower, sane z-index, keep ✕. (WT-1)
- **W2 — Chat ledger shows BOTH your prompts and the wizard's replies; memory persists.** Today the
  visible log stores only wizard lines; LLM memory exists but the on-screen history doesn't show your
  side. → role-tagged history + token-aware persistent memory. (WT-2 + token cap S5a)
- **W3 — Ledger closes easily: ✕ + Esc + click-away.** Root cause: only the 💬 toggle closed it. (WT-3)
- **W4 — Bubble stops re-appearing.** Root cause: ambient-banter interval + sayAmbient re-firing →
  throttle, respect mute, cooldown after overlays. (WT-4 + dbg-7)
- **F1 — Render-stability foundation.** The views are defined inline and remount on every tick/fx —
  this is the root cause behind the earlier add-front focus bug and restarts the knight idle loops.
  Convert to render-helpers + memoize sprites + live reduced-motion. Prereq for all animation. (S1)
- **F2 — FX safety net + one `removeItem()`** — fixes the **subtask-orphan-on-delete** bug, caps fx,
  no setState-after-unmount. (S6)
- **F3 — Motion vocabulary tokens** — one easing/timing language ("casts overshoot, transitions
  glide"); must land before new motion. (S7)
- **R1 — Recurrence Trust Pack** — fixes monthly date drift + the recurring-parent-loses-subtasks
  follow-up; adds the first pure-function harness asserts. (S2)
- **C1 — Quick cleanup wins** — `short()` crash guard, gcalSync double-fire guard, uid-collision
  sequence. (dbg-8/3/13)

## TIER 2 — SHOULD (your side-edits + high-impact wins)
- **A1 — Fierier fireball + more magical fx** *(you asked)* — layered flame gradients, rising embers,
  heat glow, projectile trails, impact shockwaves, arcane shimmer/runes on beams & conjure. (fx-1…6)
- **A2 — War room made genuinely useful & clarifying** *(you asked)* — per-front data-viz bars
  (load/overdue/momentum/P1), camera push-in + speaker focus-pull cinematics, march-in transitions,
  real per-front takes. (war-council-viz + S8 + war-council-transition)
- **A3 — "Free" motion pass on boring functions** — modal open, the task-check pop, tab/view/
  front-select, stat/tier number pops, sync-confirm, subtask cascade, first-move arrival. (motion audit)
- **P1 — Focus-mode notepad** *(you asked)* — per-task, persisted thoughts/ideas. (focus-notepad)
- **K1 — Pun knight names tied to the front** *(you asked)* — deterministic generator for manual
  fronts + the wizard mints puns when it creates a front. (knight-pun-helper + knight-pun-llm)
- **I1 — "Next revenue move" + objection/follow-up drafter** — zero-token ranking of the next
  money task + a bounded wizard call that drafts a follow-up into the task notes. (S4)
- **I2 — Wizard memory ledger** — it remembers key facts you tell it (rides after the token cap). (S5b)
- **G1 — Campaign Spine** — one coherent streak + combo + cauldron-flare reward loop. (S3)

## TIER 3 — COULD (polish)
- **A4 — Wizard micro-moods** (pleased/concern) + casting run. (S11)
- **A5 — Semantic motion**: cold "cull" for delete vs warm "burn" for complete. (S12)
- **A6 — Remaining motion-audit polish**: onboarding step slide, swatch flip, saving pulse, etc.

## DEFERRED (with reasons, from the review)
- Real Google Calendar **write** — rejected: GIS scope is read-only (capability mismatch).
- Sound/SFX layer, PWA/OS notifications, Dawn/Dusk briefings, mobile swipe gestures, chainable
  focus — bigger/riskier; their own future round.

## Implementation order (if approved)
Cleanup quick-wins → F3 tokens → F2 fx/removeItem → F1 render-stability → R1 recurrence trust →
W1–W4 wizard text → A1 fx → A2 war room → A3 free motion → P1 notepad → K1 pun names → I1 → I2 →
G1 → (could tier). Green gate + commit after each.
