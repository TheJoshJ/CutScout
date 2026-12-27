# CutScout design system: grease pencil

Film editors marked the frame they wanted with a yellow grease pencil. CutScout does the same for recordings, and the interface follows from that: quiet graphite surfaces, and one yellow that always means "CutScout marked this".

The tokens live in `apps/desktop/src/renderer/src/styles.css`. The controls live in `components/ui`. Use them before writing new ones.

## Color

| Token | Use |
| --- | --- |
| `frame` | The window behind everything: title bar and navigation |
| `background` | The screen |
| `card` | Something raised off the screen: inputs, notices, panels |
| `popover` | Menus, dialogs, toasts. Always with `shadow-float` |
| `well` | Something sunk into the screen: empty video frames, segmented controls |
| `hover`, `selected` | Overlays for rows and buttons |
| `foreground`, `muted-foreground` | Text. There are only these two |
| `border` | Dividers |
| `input` | Outlines of controls and the track of a switch that is off. At least 3:1 against every surface |
| `primary` | Solid ink (light) or paper (dark). The one main action on a screen |
| `mark` | Search matches, moments, the clip range. Never decoration, never a button that marks nothing |
| `info` | Focus rings and links |
| `success`, `destructive` | Outcomes and irreversible actions |
| `speaker-1` to `speaker-8` | Who is talking. Get them from `lib/speakers.ts`, never by hand |

Do not add a color. Do not use Tailwind's palette colors. Text over video uses white on `black/75`.

## Type

Archivo Variable, for everything. Its width axis does the work a second typeface would: page titles are slightly wide, numbers are condensed.

- `text-2xl` page title, `text-lg` section title, `text-base` group title, `text-sm` everything else, `text-xs` secondary details. Nothing is smaller than 12px.
- Every timecode, count, size and percentage that can change or line up uses the `timecode` utility.
- Headings use sentence case. No uppercase labels, no letter-spaced captions, no monospace.

## Shape and space

- Radii: 4px chips, 6px controls, 8px panels and video frames, 12px dialogs.
- Spacing in steps of 4px. Rows are at least 32px high and controls are 32px (`default`) or 28px (`sm`).
- Separate with space first, a divider second, a box last. Do not put a card inside a card.
- `Page` gives every screen its width, title and scrolling. `EmptyState` covers "nothing here".

## Behavior

- Every action answers: a pressed state at once, a `Spinner` when it takes longer, a toast when it finishes elsewhere.
- Run calls through `attempt("What didn’t happen", action)` from the store. It shows failures in plain words. When a whole screen depends on the result, say so there with a way to try again. Never show a failure as "nothing found".
- A toast waits while the pointer or focus is on it, and stays longer when it has an action or an error. It sits over the side column, never over a video’s or short’s controls.
- Menus, tooltips, dialogs and toasts go where `usePortalHost` says, or they are invisible in full screen.
- Never disable a control without saying why nearby.
- Ask for confirmation (`ConfirmDialog`) only when something is lost for good. Name the thing and the loss.
- Closing something puts focus back on what opened it.
- Everything works from the keyboard. Icon-only buttons have an `aria-label` and a `Tooltip`.
- Motion is 100 to 200ms and only explains a change. `prefers-reduced-motion` turns it off.
- The layout works from 900px wide. Below 1100px the navigation shows icons only.

## Words

- Name things the way people do: "Transcribing", "Searchable", "Needs speech recognition". Not "chunked", "embedding", "diarization", "ingestion", "job" or "asset".
- Say what happened and what to do next: "The drive isn’t connected. Plug it in, then scan again."
- Buttons are verbs: "Export MP4", "Name this voice".
- Short sentences, no exclamation marks, curly quotes and apostrophes.

## Signature

`MomentStrip` draws a whole video as one line with a slanted yellow tick at each moment. Use it wherever moments in a video are listed. The `marked` utility gives matched words the uneven edge of a real pencil stroke.
