# Source walkthrough

- **cooled-route**. The tenth coin clears the fifth vault.
- **lava-route**. Lava burns a coin before its delivery counts.
- **cooling-boundary**. A water contact at exactly 24 pixels does not cool lava.

These snapshots are based on the template source at `templates/games/pin-rescue/index.html`. The [replays](replays.json) fix each starting state and input. The included artwork is the template cover.

The balance case budgets the authored cool-all-lava route in vault five. It uses a one-to-one water capacity and estimates sequential fall time before contact and delivery. The standalone replay exercises the listed rule decisions and leaves rendering and live input timing to the host.
