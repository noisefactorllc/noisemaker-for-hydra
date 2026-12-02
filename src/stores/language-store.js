import i18next from 'i18next'
import i18nextBrowserLanguageDetector from 'i18next-browser-languagedetector'

import languageResources from './text-elements.js'

i18next
  .use(i18nextBrowserLanguageDetector)
  .init({
    debug: true,
    fallbackLng: 'en',
    partialBundledLanguages: true,
    resources: languageResources
  })

export default function store(state, emitter) {
  const languages = {}

  updateAvailableLanguages()

  emitter.on('set language', (lang) => {
    i18next.changeLanguage(lang, () => {
      state.translation.selectedLanguage = lang
      emitter.emit('render')
    })
  })

  function updateAvailableLanguages() {
    Object.keys(languageResources).forEach((key) => {
      // for some reason, 'pt-br' was not working, use just pt instead
      const k = key.split('-')[0]
      languages[k] = i18next.getFixedT(k)('language-name')
    })

    state.translation = {
      t: i18next.t,
      languages: languages,
      selectedLanguage: i18next.language,
      textDirection: i18next.language === 'ar' ? 'rtl' : 'ltr'
    }
  }
}
