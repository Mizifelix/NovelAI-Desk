'use strict';
function bindV2InputComposition() {
  const composing = new WeakSet(), completedInputs = new WeakMap();
  document.addEventListener('compositionstart', event => {
    composing.add(event.target);
  }, true);
  document.addEventListener('input', event => {
    if (event.isComposing || composing.has(event.target)) {
      event.stopImmediatePropagation();
      return;
    }
    completedInputs.set(event.target, (completedInputs.get(event.target) || 0) + 1);
  }, true);
  document.addEventListener('compositionend', event => {
    const target = event.target, revision = completedInputs.get(target) || 0;
    composing.delete(target);
    // Some WebView IMEs omit the final input event. Commit once, after any native final input.
    setTimeout(() => {
      if (target.isConnected && !composing.has(target) && (completedInputs.get(target) || 0) === revision)
        target.dispatchEvent(new Event('input', {bubbles: true}));
    }, 0);
  }, true);
  document.addEventListener('keydown', event => {
    if ((event.isComposing || composing.has(event.target)) &&
        (event.key === 'Enter' || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's')))
      event.stopImmediatePropagation();
  }, true);
}
