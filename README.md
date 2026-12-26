# WW2 Commander

**To play:** open `index.html` in Chrome or Edge. Nothing to install, and it runs offline.

Four battles, each from either side or watched as it happened: **Denmark Strait** (May 24, 1941), **Midway** (June 4, 1942), the **Battle of Britain** (September 15, 1940) and **Stalingrad, the encirclement** (November 19 to 24, 1942). Next: Convoy ONS 5.

**The mouse:** on a bridge, outside, in the air or beside your troops, one left click takes hold of the view and the next lets go. Esc also lets go. Holding the button and dragging works too.

| File | What is in it |
| --- | --- |
| `js/data-denmark.js`, `js/data-midway.js`, `js/data-britain.js`, `js/data-stalingrad.js` | Every historical number for a battle, with its source. **Correct history here.** |
| `js/briefs.js`, `js/briefs-midway.js`, `js/briefs-britain.js`, `js/briefs-stalingrad.js` | Every word on screen: choices, cards, verdicts, the watch script, the list of estimates |
| `js/sim-sea.js`, `js/sim-midway.js`, `js/sim-britain.js`, `js/sim-stalingrad.js` | The rules. The tuned estimates are together at the top of each, under `TUNE` |
| `js/kit-midway.js`, `js/kit-britain.js`, `js/kit-stalingrad.js` | What is particular to those battles: full-size view, table, orders and keys, labels, report |
| `js/main.js` | What every battle shares: menus, cards, time, mouse, gamepad, watch mode. Also Denmark Strait's orders |
| `js/models-sea.js`, `js/models-air.js`, `js/models-land.js` | Ships, carriers, aircraft, tanks, trucks, horses and men, built in code |
| `js/scene-sea.js`, `js/scene-air.js`, `js/scene-land.js` | Sea, sky, smoke and gunfire; aircraft, cloud and the land from the air; the winter steppe |
| `js/plot-sea.js`, `js/plot-air.js` | The plotting tables |
| `js/coast.js`, `js/map-stalingrad.js` | Coastline and rivers from Natural Earth (public domain) |
| `js/tracks.js` | Turns recorded courses, positions and times into movement |
| `js/pad.js`, `js/audio.js` | Gamepad (from RevWarCommander) and sounds |
| `review.html` | The recorded tracks of Denmark Strait and Midway, with open questions |
| `test/` | Not needed to play. `check.js` tests the history. `batch.js`, `batch-midway.js`, `batch-britain.js` and `batch-stalingrad.js` compare many battles with the record (add `100 all` to the last three to try every choice). `choices.js` and `collide.js` are for Denmark Strait |

**Watch mode** follows the recorded courses. At Denmark Strait and Midway the hits also land where the sources put them. For the Battle of Britain the routes and Park's orders are the recorded ones, and the fights are one simulated run whose losses came closest to the record. At Stalingrad every corps follows its recorded places and hours. **When you play,** the enemy keeps to his recorded orders until your moves take the battle somewhere else.

Source tags: C is worked out from sourced figures, E is an estimate, K is general knowledge that still needs a source, R is a ruling by the game's author, and `null` means not found yet.

Settings are saved in the browser as `ww2` and `ww2-pad`. The first time, the gamepad setup is read from RevWarCommander's `rwc-pad` if it is there.
