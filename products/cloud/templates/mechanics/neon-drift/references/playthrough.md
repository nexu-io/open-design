# Source walkthrough

- **near-miss**. Grazing a car on its first pass recovers boost.
- **wide-pass**. A wide pass preserves fuel.
- **collision-edge**. The lane and depth checks use strict boundaries.

These snapshots are based on the template source at `templates/games/neon-drift/index.html`. The [replays](replays.json) fix each starting state and input. The included artwork is the template cover.

The balance case budgets one full lane change and one boosted conflict window between close traffic arrivals. The standalone replay exercises the listed rule decisions and leaves rendering and live input timing to the host.
