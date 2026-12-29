# Source walkthrough

- **shoot-first**. Destroy a wave-three comet before it hits the station.
- **leave-comet**. A living comet hits the station during ship invulnerability.
- **shield-empty**. The last shield ends the run.
- **wave-clear**. A cleared wave restores one shield up to five.

These snapshots are based on the template source at `templates/games/comet-guard/index.html`. The [replays](replays.json) fix each starting state and input. The included artwork is the template cover.

The balance case budgets wave-three shots during the spawn interval and uses the short approach from the top edge for its intercept window. The standalone replay exercises the listed rule decisions and leaves rendering and live input timing to the host.
