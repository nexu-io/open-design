# Source walkthrough

- **eat-small**. Eat small food and finish tied for first.
- **skip-large**. Oversize food leaves the player behind.
- **radius-edge**. Food at the collision radius is out of reach.
- **rival-cap**. Rival feeding obeys cooldown and caps the last bite.

These snapshots are based on the template source at `templates/games/slime-swell/index.html`. The [replays](replays.json) fix each starting state and input. The included artwork is the template cover.

The balance case budgets the fixed starter food cluster plus a central foraging route. It compares player and rival movement over that route. Random food placement is outside this estimate. The standalone replay exercises the listed rule decisions and leaves rendering and live input timing to the host.
