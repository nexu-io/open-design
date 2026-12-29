# Source walkthrough

- **matching-swap**. Swap into a row and earn 120 points.
- **reverted-swap**. Undo a swap that creates no match.
- **last-move-cascade**. A cascade on the last move wins before the move limit settles.

These snapshots are based on the template source at `templates/games/glyph-garden/index.html`. The [replays](replays.json) hold the starting board fixed. The two recorded cell values describe the immediate swap, before cleared tiles are refilled. The last-move case supplies a fixed three-tile refill match instead of drawing random glyphs. The included artwork is the template cover.

The balance case uses a fixed score budget of four ordinary three-tile clears and one three-tile cascade per five successful swaps. Random refills can produce longer chains. The standalone replay exercises the listed rule decisions and leaves rendering and live input timing to the host.
