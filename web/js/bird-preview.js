(() => {
  const registry = window.LarkBirds, species = document.getElementById('species');
  const actor = document.getElementById('actor'), animation = document.getElementById('animation');
  let paused = false;
  for (const [id, name] of registry.birds) { const option = document.createElement('option'); option.value = id; option.textContent = name; species.append(option); }
  species.value = registry.selected();
  const profiles = { 'snow-owl': [6, 9], eagle: [5, 2], falcon: [2, 5], hummingbird: [1.5, 3], 'blue-jay': [2.5, 7], penguin: [4, 6], flamingo: [5, 3] };
  function render() {
    actor.replaceChildren(registry.make(species.value, 160));
    const [tempo, tilt] = profiles[species.value] || [3.5, 4];
    actor.style.setProperty('--tempo', tempo + 's'); actor.style.setProperty('--tilt', tilt + 'deg');
    actor.dataset.state = animation.value;
    document.getElementById('state-label').textContent = animation.selectedOptions[0].textContent;
    actor.getAnimations().forEach(a => { a.currentTime = 0; });
    syncPause();
  }
  function syncPause() { actor.classList.toggle('paused', paused || document.hidden); }
  species.addEventListener('change', render); animation.addEventListener('change', render);
  document.getElementById('replay').addEventListener('click', render);
  document.getElementById('pause').addEventListener('click', event => { paused = !paused; event.target.textContent = paused ? 'Play' : 'Pause'; event.target.setAttribute('aria-pressed', String(paused)); syncPause(); });
  document.addEventListener('visibilitychange', syncPause);
  document.getElementById('choose').addEventListener('click', async () => {
    const status = document.getElementById('selection');
    try {
      const netFetch = window.LarkNet ? window.LarkNet.fetch : fetch;
      const response = await netFetch('/api/share', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Lark': '1' }, body: JSON.stringify({ action: 'avatar', bird: species.value }) });
      const result = await response.json().catch(() => ({ ok: false, error: 'Could not save bird' }));
      if (!response.ok || result.ok === false) throw new Error(result.error || 'Could not save bird');
    } catch (error) { status.textContent = error.message; return; }
    registry.save(species.value);
    document.getElementById('selection').textContent = registry.selected() === species.value ? species.selectedOptions[0].textContent + ' selected for Lark Share.' : 'Selection could not be saved.';
  });
  render();
})();
