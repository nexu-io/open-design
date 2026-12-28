# Source walkthrough

- **change-lane**. Change to the reward lane and earn ten points.
- **stay-lane**. Stay in the obstacle lane and lose a shield.
- **last-shield**. A collision on the final tick can still end the run.

These snapshots are based on the template source at `templates/games/sky-runner/index.html` and the settlement helpers in `logic.js`. The [replays](replays.json) fix obstacle and reward lanes and report the settled score after contact, including any coin collected on that tick. The included artwork is the template cover.

The balance case checks late-round reaction time in the final half of the visible approach and budgets consecutive arrivals against the available shields. The standalone replay exercises the listed rule decisions and leaves rendering and live input timing to the host.
