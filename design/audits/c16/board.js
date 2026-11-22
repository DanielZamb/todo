(() => {
  const form = document.querySelector(".controls");
  if (!form) return;
  const pairs = Array.from(document.querySelectorAll(".pair"));
  const selects = Array.from(form.querySelectorAll("select"));
  const initial = new URLSearchParams(location.hash.slice(1));
  for (const select of selects) {
    const value = initial.get(select.name);
    if (Array.from(select.options).some(option => option.value === value)) select.value = value;
  }
  function update(changed) {
    const wanted = Object.fromEntries(selects.map(select => [select.name, select.value]));
    const candidates = changed ? pairs.filter(pair => pair.dataset[changed] === wanted[changed]) : pairs;
    const weight = {state: 8, source: 4, layout: 2, theme: 1};
    const matches = pair => selects.reduce((total, select) =>
      total + (pair.dataset[select.name] === wanted[select.name] ? weight[select.name] : 0), 0);
    const selected = candidates.reduce((best, pair) => matches(pair) > matches(best) ? pair : best, candidates[0]);
    if (!selected) return;
    for (const pair of pairs) pair.hidden = pair !== selected;
    for (const select of selects) select.value = selected.dataset[select.name];
    const params = new URLSearchParams(selects.map(select => [select.name, select.value]));
    history.replaceState(null, "", "#" + params);
  }
  form.addEventListener("change", event => update(event.target.name));
  form.hidden = false;
  update();
})();
