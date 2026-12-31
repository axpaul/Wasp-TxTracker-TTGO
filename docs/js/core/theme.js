/**
 * @file theme.js
 * @brief Shared light/dark theme: the saved choice wins, otherwise the system setting is followed.
 *
 * Classic script, loaded in <head> before the stylesheets, so the page never flashes in the wrong
 * theme. Both consoles share one origin, hence the same key: a choice made in one applies to both.
 */
(() => {
  const KEY = 'nectar_theme';
  const root = document.documentElement;
  const systemDark = window.matchMedia('(prefers-color-scheme: dark)');

  function readChoice() {
    try {
      const saved = localStorage.getItem(KEY);
      return saved === 'dark' || saved === 'light' ? saved : null;
    } catch (_) {
      return null;
    }
  }

  // Kept in memory too, so the button still works when storage is blocked.
  let choice = readChoice();

  function apply() {
    root.dataset.theme = choice ?? (systemDark.matches ? 'dark' : 'light');
    window.dispatchEvent(new Event('nectar:theme'));
  }

  window.NectarTheme = {
    get isDark() {
      return root.dataset.theme === 'dark';
    },
    toggle() {
      choice = this.isDark ? 'light' : 'dark';
      try {
        localStorage.setItem(KEY, choice);
      } catch (_) {
        // The choice then lasts until the page is closed.
      }
      apply();
    }
  };

  systemDark.addEventListener('change', apply);
  // Another tab (station or tracker console) changed the theme.
  window.addEventListener('storage', (event) => {
    if (event.key === KEY || event.key === null) {
      choice = readChoice();
      apply();
    }
  });

  apply();
})();
