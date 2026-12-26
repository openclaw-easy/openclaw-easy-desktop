# How the app looks

One calm product for people without technical knowledge. The look is the sea the lobster lives in: navy in dark mode, pale daylight in light mode. Coral is the one loud thing. The same fonts and coral are on the website.

## Colours (`styles/globals.css`, names in `tailwind.config.js`)

- `page`, `side`, `card`, `well`: the window, the sidebar, things lying on the page, areas sunk into a card.
- `ink` titles, `body` text, `soft` second text. All reach 4.5:1 on every surface, tints included.
- `line` separates; `edge` is the border of anything to click or type in (3:1).
- `coral` is the one main action of a page or dialog, never more than one, never decoration. Notices never have it: they give way to the page. A choice that is already in use gets a plain button.
- `sea` is chosen, on, links, focus and information. `ok` works, `warn` needs attention, `bad` is broken or deletes. Colour never stands alone: there is always a word.
- Other icons are `soft`. Company signs keep their own colours.

## Type

Gabarito (`font-display`) for headings, Atkinson Hyperlegible Next for the rest, its Mono for code. Seven sizes, `text-xs` (12.5px) to `text-3xl`; nothing smaller. Sentence case everywhere, no capitals for labels, no dots or dashes between facts: leave a gap.

## Shapes

`rounded-ctl` for controls, `rounded-card` for cards and rows, `rounded-panel` for dialogs. `rounded-say` is a speech bubble: what the app or the assistant says (`Notice`, answers). `rounded-out` is what the person says. Cards are flat with a border; `shadow-float` is only for what floats: dialogs and menus.

## Building a page

- `Page` gives the title, one sentence, the page's own buttons and the width (900px). No second title.
- `Section` for a part with a heading, `Rows`/`Row` for lists of things, `Card` for the rest. Don't put cards into cards; use `well`.
- `Loading`, `Empty` (the lobster says what belongs here and how to begin), `Notice` for every state that needs words.
- `Button`: `primary` (once), `secondary`, `quiet`, `quietDanger` before a question, `danger` only inside the question. `IconButton` needs a label. `TextButton` inside sentences.
- `Field` with `Input`, `Textarea`, `Select`, `SecretInput`; `Switch` for on/off at once, `Checkbox` in forms, `Segmented` for two to four short choices, `Choices` for choices that need a sentence.
- `Dialog` and `ConfirmDialog`, never `alert` or `confirm`. Buttons go into `actions`, which stay in view while the content scrolls. Cancel has the focus when something would be lost.
- A switch or a choice shows what is saved, never what was just clicked. While it saves it is not available and a small wheel turns next to it. If that fails it stays as it was and the page says why.
- Text that takes a while to write reports itself with `useUnsaved`; whatever would close it goes through `askBeforeLosing`.
- `useToast` for "done" and for failures that have no place on the page. A failure stays next to what failed whenever there is a place.

## Movement and keys

140–180 ms, only as an answer to an action; nothing moves by itself except a turning circle while work goes on. The system's "reduce motion" switches it off. Everything works from the keyboard and shows the focus ring from `globals.css`. Enter must not send while an input method is composing (`isComposing`).

## Words

Short, concrete, six languages in the same change. A button says what happens and keeps its name in the message afterwards. "Saved" is not "tested". Try the smallest window (990×600) and German.
