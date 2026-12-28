// The presenter inherits Studio's CSP. Only the JSON block varies per deck.
export const presenterScript = `(() => {
  const { notes, total, token } = JSON.parse(document.getElementById('om-presenter').textContent);
  const deck = document.getElementById('deck');
  let cur = 0, sec = 0;
  function configureDeck() {
    if (token) deck.contentWindow.postMessage({ type: 'om:design-deck-mode', token, enabled: true, singlePage: true }, '*');
  }
  deck.addEventListener('load', configureDeck);
  window.addEventListener('message', event => {
    if (event.source === deck.contentWindow && event.data?.type === 'om:design-deck-ready' && event.data.token === token) configureDeck();
  });
  function render() {
    document.getElementById('counter').textContent = (cur + 1) + ' / ' + total;
    document.getElementById('notes').textContent = notes[cur] || 'No speaker notes for this slide.';
  }
  function go(index) {
    cur = Math.max(0, Math.min(total - 1, index));
    deck.contentWindow.postMessage({ type: 'od:slide', action: 'go', index: cur }, '*');
    render();
  }
  document.getElementById('prev').addEventListener('click', () => go(cur - 1));
  document.getElementById('next').addEventListener('click', () => go(cur + 1));
  document.getElementById('reset').addEventListener('click', () => { sec = 0; });
  setInterval(() => {
    sec++;
    document.getElementById('timer').textContent = String(Math.floor(sec / 60)).padStart(2, '0') + ':' + String(sec % 60).padStart(2, '0');
  }, 1000);
  window.addEventListener('keydown', event => {
    if (event.key === 'ArrowRight' || event.key === ' ') go(cur + 1);
    if (event.key === 'ArrowLeft') go(cur - 1);
  });
  render();
})();`;
