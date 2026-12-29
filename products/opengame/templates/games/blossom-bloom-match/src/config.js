export const FIELD = { width: 400, height: 720, capacity: 3, maxStep: 0.05 };
export const SCORING = { match: 120, chainWindow: 5, chainLimit: 5, second: 8 };

// Each letter is a blossom. A dash is an empty pot. Pots fill shelves from left to right.
export const FLOWERS = {
  R: { name: 'Rose', shape: 'rose', pale: '#ffc2c8', bright: '#f96c8b', shade: '#9f234f' },
  S: { name: 'Sunflower', shape: 'sun', pale: '#fff3ba', bright: '#ffcd48', shade: '#d67a22' },
  T: { name: 'Tulip', shape: 'tulip', pale: '#ffd2b2', bright: '#ff8d63', shade: '#b4403d' },
  I: { name: 'Iris', shape: 'iris', pale: '#d5deff', bright: '#9289ee', shade: '#514299' },
  L: { name: 'Lily', shape: 'lily', pale: '#fff9e1', bright: '#f1dded', shade: '#b17ba9' },
  M: { name: 'Marigold', shape: 'marigold', pale: '#f9ee8c', bright: '#ffad37', shade: '#bd501d' }
};

export const STAGES = [
  { name: 'First Buds', seconds: 55, pots: 'RR SS RS' },
  { name: 'Morning Dew', seconds: 60, pots: 'RRT SSR TTS -' },
  { name: 'Iris Walk', seconds: 65, pots: 'RRS SST TTI IIR -' },
  { name: 'Lily Terrace', seconds: 68, pots: 'RRS RST TTI IIL LLS -' },
  { name: 'Sunlit Steps', seconds: 70, pots: 'RST SIL TIR LMR MLS TIM -' },
  { name: 'Rose Arcade', seconds: 70, pots: 'RSR SIL TIR LMR MLS TIM RRT -' },
  { name: 'Golden Arbor', seconds: 68, pots: 'RMM SIL TIR LMR MLS TIM RMT RSR -' },
  { name: 'Secret Terrace', seconds: 64, pots: 'RML SMI RLR LMT MMR TSS RSS RIM TSI -' },
  { name: 'Amber Hour', seconds: 60, pots: 'MTR SMI RLR LMT MMR TIS RSS RMT TSI STL -' },
  { name: 'Full Bloom', seconds: 58, pots: 'MTI SMI RLR LMT MMR TIS RSS RIT TSI STM RIL -' }
].map(stage => ({ ...stage, pots: stage.pots.split(' ').map(pot => pot === '-' ? [] : [...pot]) }));
