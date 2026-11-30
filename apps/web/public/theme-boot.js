(() => {
  try {
    const stored = window.localStorage.getItem("hauntproof.theme.v1");
    const theme = stored === 'daylight' || stored === 'seance' ? stored : 'seance';
    document.documentElement.dataset.theme = theme;
  } catch {
    document.documentElement.dataset.theme = 'seance';
  }
})();
