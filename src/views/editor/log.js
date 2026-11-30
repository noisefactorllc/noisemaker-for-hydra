var logElement

const renderDiagnosticLog = (el, msg, className = '') => {
  if (!el) return
  const text = msg === undefined || msg === null ? '' : String(msg)
  const doc = el.ownerDocument || (typeof document !== 'undefined' ? document : null)
  if (!doc) {
    el.textContent = ` >>  ${text}  `
    return
  }
  const span = doc.createElement('span')
  if (className) span.className = String(className)
  span.textContent = ` ${text} `
  el.textContent = ''
  el.appendChild(doc.createTextNode(' >> '))
  el.appendChild(span)
  el.appendChild(doc.createTextNode(' '))
}

const init = (el) => {
  // logElement = document.createElement('div')
  // logElement.className = "console cm-s-tomorrow-night-eighties"
  // document.body.appendChild(logElement)
  logElement = el
}
const log = (msg, className = "") => {
  console.log('logging', msg, className)
  renderDiagnosticLog(logElement, msg, className)
}
const hide = () => {
  if (logElement) logElement.style.display = 'none'
}
const show = () => {
  if (logElement) logElement.style.display = 'block'
}
const toggle = () => {
  if (logElement.style.display == 'none') {
    logElement.style.display = 'block'
  } else {
    logElement.style.display = 'none'
  }
}


const exports = { init, log, hide, show, toggle, renderDiagnosticLog }
export { exports as default, log, hide, show, toggle, renderDiagnosticLog }