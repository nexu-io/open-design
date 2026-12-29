# Source walkthrough

- **pass-gate**. A centered gate pass adds three seconds.
- **miss-gate**. A wide gate miss costs four seconds.
- **qualifying-edge**. The final gate requires six passes and has a strict lane boundary.

These snapshots are based on the template source at `templates/games/tidebreaker/index.html`. The [replays](replays.json) fix each starting state and input. The included artwork is the template cover.

The balance case budgets a qualifying route at cruise speed with the first two gates missed and no wave boost. It checks the time and lane changes available between gates. The standalone replay exercises the listed rule decisions and leaves rendering and live input timing to the host.
