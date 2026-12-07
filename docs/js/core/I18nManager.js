/**
 * @file I18nManager.js
 * @brief Shared localization manager (FR/EN) for Nectar & Wasp-TX web consoles.
 */

export class I18nManager {
  /**
   * @param {Object} options
   * @param {Object} options.translations Dictionary keyed by language code ('fr', 'en').
   * @param {string} [options.storageKey='app_lang'] LocalStorage key for selected language.
   * @param {string} [options.defaultLang='fr'] Fallback language code.
   */
  constructor({ translations, storageKey = 'app_lang', defaultLang = 'fr' }) {
    this.translations = translations;
    this.storageKey = storageKey;
    this.defaultLang = defaultLang;
    this.currentLang = defaultLang;
  }

  /**
   * Initializes language from localStorage or browser preferences and binds switcher buttons.
   */
  init() {
    const btnFr = document.getElementById('btn-lang-fr');
    const btnEn = document.getElementById('btn-lang-en');

    btnFr?.addEventListener('click', () => this.setLanguage('fr'));
    btnEn?.addEventListener('click', () => this.setLanguage('en'));

    const savedLang = localStorage.getItem(this.storageKey);
    if (savedLang === 'fr' || savedLang === 'en') {
      this.setLanguage(savedLang);
      return;
    }

    const browserLang = navigator.language || navigator.userLanguage || '';
    this.setLanguage(browserLang.startsWith('en') ? 'en' : this.defaultLang);
  }

  /**
   * Returns the active language code.
   * @returns {string}
   */
  getLang() {
    return this.currentLang;
  }

  /**
   * Translates a dictionary key with optional `{placeholder}` substitutions.
   * @param {string} key
   * @param {Object} [replacements={}]
   * @param {string} [lang=this.currentLang]
   * @returns {string}
   */
  t(key, replacements = {}, lang = this.currentLang) {
    let text = this.translations[lang]?.[key] ?? this.translations[this.defaultLang]?.[key] ?? key;
    for (const [placeholder, value] of Object.entries(replacements)) {
      text = text.replace(`{${placeholder}}`, String(value));
    }
    return text;
  }

  /**
   * Applies a language across the DOM and notifies listeners via 'lang-changed'.
   * @param {string} lang
   */
  setLanguage(lang) {
    const normalized = lang === 'en' ? 'en' : 'fr';
    this.currentLang = normalized;
    localStorage.setItem(this.storageKey, normalized);
    document.documentElement.setAttribute('lang', normalized);

    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      const value = this.translations[normalized]?.[key];
      if (!value) return;

      if (el.hasAttribute('data-i18n-html') || (value.includes('<') && value.includes('>'))) {
        el.innerHTML = value;
      } else {
        el.textContent = value;
      }
    });

    document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      const key = el.getAttribute('data-i18n-placeholder');
      const value = this.translations[normalized]?.[key];
      if (value) el.setAttribute('placeholder', value);
    });

    document.querySelectorAll('[data-i18n-title]').forEach((el) => {
      const key = el.getAttribute('data-i18n-title');
      const value = this.translations[normalized]?.[key];
      if (value) el.setAttribute('title', value);
    });

    document.querySelectorAll('[data-i18n-aria-label]').forEach((el) => {
      const key = el.getAttribute('data-i18n-aria-label');
      const value = this.translations[normalized]?.[key];
      if (value) el.setAttribute('aria-label', value);
    });

    const btnFr = document.getElementById('btn-lang-fr');
    const btnEn = document.getElementById('btn-lang-en');
    if (btnFr && btnEn) {
      const isFr = normalized === 'fr';
      btnFr.classList.toggle('active', isFr);
      btnFr.setAttribute('aria-pressed', String(isFr));
      btnEn.classList.toggle('active', !isFr);
      btnEn.setAttribute('aria-pressed', String(!isFr));
    }

    window.dispatchEvent(new CustomEvent('lang-changed', { detail: normalized }));
  }
}
