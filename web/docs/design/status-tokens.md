# Status colour tokens

Date: 2026-12-15

Studio Desk status pills use shared background and foreground custom properties
in `app/studio.css`. Each pair was measured with the WCAG relative-luminance
formula. Every pair meets AA for normal text (4.5:1 or higher).

| Token pair | Background | Foreground | Contrast | Used for |
| --- | --- | --- | --- | --- |
| `--state-done-bg` / `--state-done-fg` | `#e5eadf` | `#3a4e36` | 7.39 | Done, completed, this window |
| `--state-action-bg` / `--state-action-fg` | `#f1e5dd` | `#794528` | 6.31 | Needs review, accepted, failed, two-step badge |
| `--state-alert-bg` / `--state-alert-fg` | `#f1d6c3` | `#7b3d22` | 5.98 | Blocked, alert |
| `--state-progress-bg` / `--state-progress-fg` | `#e9e4d7` | `#514833` | 7.12 | Running, in progress |
| `--state-neutral-bg` / `--state-neutral-fg` | `#e4ddd1` | `#382b25` | 10.10 | Queued, waiting, default |

Other measured pairs:

| Pair | Contrast |
| --- | --- |
| Soft text `#62564a` on card `#faf8f3` | 6.71 |
| Accent `#8d4f2c` on paper `#f4f1ea` | 5.66 |
| Sidebar link `#ded4c6` on night `#1c1a16` | 11.86 |
| Sidebar account link `#d6a984` on night `#1c1a16` | 8.16 |
| Nav badge `#1c1a16` on `#c08a5e` | 5.82 |

## Type sizes

- State pills, session badges and meaningful metadata are 12px minimum.
- Decorative counters and nonessential micro-labels may stay smaller.
- The Security page prints session facts only: buttons, passkey controls and
  the activity log are hidden.
