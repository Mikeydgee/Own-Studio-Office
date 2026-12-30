# Studio Desk — four redesign previews

Four mockup previews of Own. Studio Desk, built with the new design skills (ui-ux-pro-max rules) and the Own. brand. Each preview is a working mockup of the Desk — the screen John opens first — using the existing sample day.

**Open the overview:** `/preview/redesign`

**Open a preview directly:**

| # | Approach | Route |
|---|----------|-------|
| 01 | Editorial Ledger | `/preview/redesign/editorial-ledger` |
| 02 | Studio Board | `/preview/redesign/studio-board` |
| 03 | Quiet Desk | `/preview/redesign/quiet-desk` |
| 04 | Drafting Room | `/preview/redesign/drafting-room` |

The **Brief** button in the top rail explains the approach, the reasons and the rules for the preview you are looking at.

## The function

Studio Desk is the private working desk of Own. Interior Design. Its first job is to answer three questions fast:

1. **What needs me now?** — five decisions waiting on the owner (a brief, a customer question, a follow-up, a template, a website idea).
2. **What is moving?** — three live projects, their stage and progress.
3. **What comes next?** — the week ahead, plus this week's numbers.

## What stays the same (spirit of the main site)

- The Own. wordmark and calm, plain English voice.
- Paper, ink and clay; Cormorant Garamond display with Space Grotesk UI; the clay full stop.
- The same sample day: five decisions for John, three projects, Next and This week.
- Studio photography and real project names (Garden Room Residence, Shop Refit, Kitchen & Snug).

## Rules used in every preview

- App shell pattern: ranked queue + detail pane where a queue exists (ui-ux-pro-max `--design-system`).
- 44px minimum touch targets; visible focus rings; keyboard path on every decision (arrows, A to approve, C to ask changes).
- Text contrast at 4.5:1 or more; status is always shown with words, not colour alone.
- Lucide SVG icons only (no emoji); 8px spacing scale; 16px minimum body text on mobile.
- Reduced motion respected; no horizontal page scroll; phone layouts are designed, not squeezed.

---

## 01 · Editorial Ledger — the refined Daybook

**Approach.** Keeps the paper, ink, clay and serif voice of today's Daybook and sharpens it into an editorial command desk. A night masthead bar sits above a ranked Needs you queue, and a reading pane holds the brief, the checks, the prepared reply and the approve controls. Studio, Next and This week follow as clean ledger columns.

**Why it fits.**
- The owner's core job is to read and decide. A front-page hierarchy puts the five decisions first and keeps evidence next to the action.
- It stays closest to the live brand, so it carries the main site's voice with the least risk.
- It scales down cleanly: on a phone the queue sits above the reader, with a bottom tab bar.

**What changes from today:** a reading pane with evidence, an editable draft and one clear primary action; keyboard flow; a "Handled today" group with undo and "Next need"; project rows that open in place to show their next step.

**Best for:** the safest, strongest evolution of the current Studio Desk. **Watch out:** the reading pane is tall; lower sections need a scroll on small laptops.

## 02 · Studio Board — the worktable

**Approach.** Turns the Desk into a warm bento grid on a plaster ground. One dark feature tile carries the top decision with its draft and Approve / Ask for changes inside the tile. The queue, three project photo cards, Next and This week sit in tiles around it.

**Why it fits.**
- Interior design is a visual craft. Photos, progress and decisions on one board feel more like the studio and less like an admin tool.
- Bento tiles are glanceable and touch-friendly for quick checks on a tablet or phone between site visits.
- It keeps the Own. palette and type but gives the layout a bolder, more modern rhythm.

**What changes from today:** four-column bento grid (two on tablet, one on phone); the top decision is actionable inside the dark tile and the queue swaps it in place; projects become photo cards with named stages and progress bars; the checks sit behind a "What Ella checked" toggle.

**Best for:** owners who want status at a glance and like a visual, magazine-like surface. **Watch out:** tiles cap how much writing fits; the full draft lives only in the feature tile.

## 03 · Quiet Desk — one decision at a time

**Approach.** Takes the dashboard off the first screen. A quiet rail lists the five decisions; the centre is one paper sheet with the current need, its brief, checks and prepared reply, one ink primary action and a text-only secondary. When the queue is clear, the desk opens the studio picture: projects, Next and This week.

**Why it fits.**
- Deciding is the owner's real job. One decision per screen removes noise and makes the approve path unmistakable.
- A short queue ritual (approve, next) suits the chat-first, assistant-led nature of Studio Desk.
- It is the most phone-native approach and the gentlest on attention.

**What changes from today:** one decision sheet at the centre with a queue rail and progress dots; a single wide ink button approves and "Ask for changes" opens an inline note; studio, next and week sit behind "Look at the studio" and open by themselves when all five are cleared; focus moves to "Next decision" after resolving.

**Best for:** an owner who feels busy and wants the desk to name the one next thing. **Watch out:** less at-a-glance context; projects and numbers need one extra click.

## 04 · Drafting Room — the evening studio

**Approach.** A three-zone workspace on warm ink and walnut: a slim sidebar, a filterable Needs you ledger and a detail pane set like a drawing sheet, with a title block, numbered checks and the prepared reply typed on a sheet of cream paper. Below, the studio floor shows project sheets, Next and This week. A Day / Evening switch flips the same layout to warm paper.

**Why it fits.**
- Studio owners review quotes, drawings and replies in the evening. A dark walnut room is easy on the eyes and makes project photos glow.
- Ruled title blocks and dimension-style progress bars express interior-design craft and precision.
- It proves the Own. palette can live in a darker, more technical register without losing warmth.

**What changes from today:** three-zone app layout; type filter chips (All, Work, Questions, Follow-ups, Approvals, Ideas); a Day / Evening switch with the reply always on a cream sheet; a studio floor with project sheets, Next timeline and This week ledger.

**Best for:** long evening review sessions and anyone who prefers a darker, quieter screen. **Watch out:** dark surfaces are less familiar for daytime admin; the Day switch covers this.

---

## Inspecting

- Press **Brief** in the top rail for the approach, reasons and rules of the preview on screen.
- Every preview is live: select a decision, edit the reply, approve it, ask for changes, undo, reset the sample day. Keys: ↑ ↓ (or ← →), A, C.
- Resize the window to check the tablet and phone layouts.
- Sample data only; nothing here reads or writes live studio records. Access uses the same `STUDIO_DEMO_ENABLED` preview gate as `/preview`.
