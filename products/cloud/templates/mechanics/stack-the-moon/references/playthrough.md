# Source walkthrough

- **perfect-streak**. A third perfect placement restores six pixels and reaches the milestone.
- **trim**. An offset exactly at the perfect threshold trims the stone.
- **edge-contact**. An edge touch has zero overlap and ends the run.

These snapshots are based on the template source at `templates/games/stack-the-moon/index.html`. The [replays](replays.json) fix each starting state and input. The included artwork is the template cover.

The balance case replays regular alignment attempts with one 60 Hz frame of lateness and checks whether the tower survives to its height goal. The standalone replay exercises the listed rule decisions and leaves rendering and live input timing to the host.
