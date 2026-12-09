# StoryCraft

**StoryCraft is a free interactive story maker that runs in your browser.** Write a choose-your-path story as cards on a map, add pictures, videos and sounds, hide items for players to collect (keys, food, coins…) and lock choices until the player has found the right item. It was made for KS3 and KS4 students, for example for interactive products in OCR Creative iMedia R097.

Live: **https://jconnolly84.github.io/storycraft/**

## What it does

- **Story map:** each passage is a card with its picture, title and first words. Drag the round **+** on a card onto another card to add a choice (or onto empty space to make a new passage as well). Double-click empty space to add a passage, drag the background to look around, use the mouse wheel to zoom, Shift+drag to select several. Arrows show every choice; locked choices are dashed with a padlock, and choices that don't go anywhere yet are red.
- **Passages:** a title, the words (blank lines make paragraphs, `**bold**`, `*italic*`), a picture or video placed above, beside or behind the words, a description of the picture for people who can't see it, and a sound or music (with a loop option that carries on into passages using the same music).
- **Items:** make items with a name, a description and a picture (12 ready-made pictures, or your own). Put them in a passage under *Items found here*: players pick them up the first time they get there and they go into a backpack bar.
- **Locks:** any choice can be *locked until they have* an item. Players see a padlock and your message ("The door is locked…") until they have it. Options: *uses it up* (the apple gets eaten), *hide the choice until they have it*, and *only once*.
- **Play:** test the whole story or *play from here*. Players choose with the mouse or by pressing 1, 2, 3…, can look at their items, and can carry on where they left off.
- **Check my story:** finds choices that go nowhere, passages nobody can reach, locks that can never be opened (the item isn't found anywhere, or only somewhere players can't get to), missing picture descriptions, endings, and very big files.
- **Looks:** six themes for the played story (Paper, Night, Forest, Comic, Space, Spooky).
- **Save and export:** *Save story* downloads a `.storycraft` file (a zip holding the story and its media) to open again later. Export a **playable story** (a zip with `index.html`, the player and a `media` folder, which opens from a folder or a website), **one HTML file** with everything inside it (for handing in), or **Twine** `.twee` (Harlowe 3; items and locks become Harlowe code).
- **Twine:** opens Twine 2 stories (library archive or published `.html`, or `.twee`). Passages, positions and links come across; Twine code is reported and lines that are only macros are left out.
- **Safe from lost work:** undo/redo, a recovery copy in the browser a moment after every change (and the story before it, when you start a new one or open a file), a save reminder every 10 minutes, a warning before closing with unsaved changes, and a safety net that catches errors, shows a message and writes the recovery copy straight away. A damaged story file is repaired as it opens rather than stopping the app.
- **Private:** nothing is uploaded and there are no accounts or analytics. Pictures, videos and sounds stay on the pupil's computer.

## How it works

- `src/model.ts`: the story format (passages, choices, items, media info) and `normalise`, which makes any loaded story safe to use.
- `src/store.ts`: the story being edited, the selection, and undo/redo (JSON snapshots; a failed edit is rolled back).
- `src/map.ts`: the story map (cards, SVG arrows, pan/zoom, drag to move or connect, drop files).
- `src/ui.ts`: the interface (tabs, passage editor, items, media, check, story settings, welcome, Play, menus, help, recovery, keyboard).
- `src/assets.ts`: media stored once by content hash; photos shrunk to 2000 px; videos up to 50 MB and sounds up to 20 MB; the ready-made item pictures.
- `src/fileio.ts`: `.storycraft` files (JSZip), the IndexedDB recovery copies, exports, and Twine import/export.
- `src/check.ts`: *Check my story*.
- `public/player/`: the story player (plain JavaScript and CSS, no libraries). The app's Play window and every exported story use the same player.

## Develop

```
npm install
npm run dev
npm run build
```

Pushing to `main` builds and deploys to GitHub Pages (`.github/workflows/deploy.yml`).

## Credits and licences

StoryCraft is MIT licensed. It uses JSZip (MIT or GPLv3); see `public/licences.txt`. StoryCraft is not connected to Twine, which is a separate project (GPL-3): StoryCraft only reads and writes Twine's file formats.
