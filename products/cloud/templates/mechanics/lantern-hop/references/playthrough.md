# Source walkthrough

- **hold-jump**. Hold the jump to reduce ascent gravity.
- **release-jump**. Release for the shorter ascent.
- **jump-limit**. A third jump request leaves the second jump untouched.
- **roof-landing**. Only a descending crossing with overlap restores jumps.

These snapshots are based on the template source at `templates/games/lantern-hop/index.html`. The [replays](replays.json) fix each starting state and input. The included artwork is the template cover.

The balance case uses two held jumps, the opening run speed, and the widest generated gap at the maximum uphill rise. The standalone replay exercises the listed rule decisions and leaves rendering and live input timing to the host.
