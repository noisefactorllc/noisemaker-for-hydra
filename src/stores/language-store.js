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

export function resolveSameOriginLocalizationUrl(rawPath, baseOrigin = window.location.origin) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) return null
  try {
    const resolved = new URL(rawPath, baseOrigin)
    if (resolved.origin !== baseOrigin) return null
    return resolved.href
  } catch (_) {
    return null
  }
}

export default function store(state, emitter) {
  const languages = {}

  const searchParams = new URLSearchParams(window.location.search)
  const lang = searchParams.get('l10n-lang')
  const path = searchParams.get('l10n-url')

  if (lang !== null && path !== null) {
    loadLanguageFromURL(lang, path)
  }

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

  function loadLanguageFromURL(lang = 'es', rawPath) {
    const safeUrl = resolveSameOriginLocalizationUrl(rawPath)
    if (!safeUrl) return
    const css = "color: purple; background: orange; font-size: 14px;padding:10px"
    console.log('%cloading translation for %s from %s', css, lang, safeUrl)
    fetch(safeUrl)
      .then(res => {
        if (!res.ok) {
          return res.text().then(text => { throw new Error(text) })
        } else {
          return res.json()
        }
      }).then(json => {
        window.i18n = i18next
        console.log('adding language', lang, json)

        // for some reason, 'pt-br' was not working, use just pt instead
        const k = lang.split('-')[0]
        i18next.addResourceBundle(k, 'translation', json)

        updateAvailableLanguages()
        emitter.emit('render')
      })
  }
}
