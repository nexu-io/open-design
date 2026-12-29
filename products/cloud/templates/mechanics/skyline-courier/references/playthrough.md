# Source walkthrough

- **ground-priority**. Use a ground jump when both jump paths are available.
- **wall-kick**. Kick away from a wall after leaving the ground.
- **grace-expires**. An expired grace window cannot launch a jump.
- **fall-timeout**. A fall with seven seconds left ends the shift.

These snapshots are based on the template source at `templates/games/skyline-courier/index.html`. The [replays](replays.json) fix each starting state and input. The included artwork is the template cover.

The balance case checks ordinary gaps on the authored route and budgets horizontal travel, wall-kick recovery, and one fall. It assumes a wall kick at the 135-pixel step. The standalone replay exercises the listed rule decisions and leaves rendering and live input timing to the host.
