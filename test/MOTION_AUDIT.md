# War-Room Motion Audit — "Free" Animation Wins (read-only proposal)

Currently-flat interactions that could get cheap, GPU-friendly, reduced-motion-safe motion.
All transform/opacity/filter only; new keyframes → `v26 ANIM LAYER` fence (App.jsx ~4816);
covered by the global reduced-motion rule (~3953); no deps; no harness impact. Single file.

Priority order (cheapest · highest-delight · highest-frequency first):

1. **Modal open** (all 6 modals) — `.bfm-backdrop` + `.bfm-modal` snap in. Add `v26-backdrop-in` (opacity) + `v26-modal-in` (translateY(12px) scale(.97)→none, overshoot). S · 5
2. **Toggle task done** — `.bfm-chk` check-fill just appears. `v26-chk-pop` (scale .6→1.18→1) + glyph draw-in. S · 5 (highest-frequency action)
3. **Tab / view switch** — `.bfm-tab.active` fill swaps instantly. `::before` scaleX(.6)→1 fill-in. S · 4
4. **Settings/priority toggles** — `.bfm-toggle button.on` instant. sliding `::after` highlight or `v26-seg-pop`. S · 3
5. **Priority change** — `PTag` hard-swaps. `v26-ptag-flip` (scale+rotate pop), red drop-shadow flash for P1. S · 4
6. **Front rail select** — `.bfm-frontbtn.active` instant. transition + left accent bar `scaleY(0)→1`. S · 4
7. **Subtask expand/collapse** — child rows pop in; chevron jump-cuts. rotate chevron + staggered `v26-subrow-in`. S · 4
8. **Stat/count numbers** — `.bfm-statn` snap. `v26-stat-tick` odometer roll (translateY) keyed on value. S · 4
9. **Empty-state CTAs** — static. finite `v26-cta-nudge` attention pulse on mount (scale 1→1.03→1, 2×). S · 3
10. **first-move card** — just renders. `v26-firstmove-in` + one-shot left-border accent sweep. S · 4
11. **Gcal sync badge** — `→G`→`G✓` hard swap. `v26-sync-confirm` (scale .5→1.2→1 + green glow). S · 4
12. **Subtask checkbox (modal)** — `.bfm-subcheck` flat. reuse `v26-chk-pop`. S · 3
13. **Snooze (+1d)** — silent. `v26-snz-slide` nudging `.bfm-due` right+fade-and-back. S · 3
14. **Cauldron tier label** — text snaps on level-up. `v26-tier-up` (scale .85→1.15→1) on `.bfm-cauldlbl`. S · 4
15. **Color/creature swatch cycle** — instant. `:active` scale + `v26-swatch-flip`. S · 3
16. **Onboarding step body** — hard-cut between steps. key on step + `v26-ob-step` slide. S · 3
17. **Focus/Recovery enter** — candidate cards static. stagger `v26-cand-in` + `v26-focus-lock`. M · 4
18. **Saving indicator** — blinks. `v26-saving-pulse` (gated @min-width:700px). S · 2

**Signature motion language:** overshoot `cubic-bezier(.3,1.4,.5,1)` for "happened-to-me" pops
(checks, tags, tiers, numbers); `cubic-bezier(.2,.9,.3,1.1)` for "surface arrived" entrances
(modals, cards, steps). Always transform+opacity(+occasional filter glow), .18–.5s, one-shot on
state change, resting at the visible end-frame (so reduced-motion + harness see only the final
static state). Selection/arrival = scale-in-from-direction; success/level-up = pop-then-settle +
brief themed glow. One legible "the war room is alive and responding to you" grammar.
