# Source walkthrough

- **charge-rounds**. Choose charged rounds for the next wave.
- **repair-shields**. Choose shields to repair and reduce incoming damage.
- **last-wave**. An empty final wave only wins with both health pools above zero.

These snapshots are based on the template source at `templates/games/starlight-bastion/index.html`. The [replays](replays.json) fix each starting state and input. The included artwork is the template cover.

The balance case budgets shots against wave-three elites after one charged-round upgrade, using the wave spawn interval and a short intercept window. The standalone replay exercises the listed rule decisions and leaves rendering and live input timing to the host.
