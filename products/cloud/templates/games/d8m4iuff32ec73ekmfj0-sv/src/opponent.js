import { opponentMove } from './game.js';

self.addEventListener('message', ({ data }) => {
  self.postMessage({ id: data.id, move: opponentMove(data) });
});
