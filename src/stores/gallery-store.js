import Gallery from './gallery.js'
let sketches

export default function galleryStore(state, emitter) {
    emitter.on('hydra loaded', function () {

        sketches = new Gallery((code, sketchFromURL) => {
          emitter.emit('load and eval code', code, false)
          if(sketchFromURL) {
            emitter.emit('ui: hide info')
          } else {
            emitter.emit('ui: show info')
          }
          emitter.emit('render')
          // @todo create gallery store
        //  console.warn('gallery callback not let implemented')
        }, state, emitter)

        state.gallery = sketches
      })

      // redundant with below
      // emitter.on('gallery:saveToURL', function () {
      //   let editor = state.editor.editor
      //   const editorText = editor.getValue()
      //   sketches.saveLocally(editorText)
      // }) 
      
      // save to url
      emitter.on('gallery: save to URL', function (code) {
        // let editor = state.editor.editor
        // const editorText = editor.getValue()
        sketches.saveLocally(code)
      }) 

      emitter.on('gallery: clear', () => {
        sketches.clear()
      })

      emitter.on('gallery:shareSketch', function () {
        let editor = state.editor.editor
        const editorText = editor.getValue()
        emitter.emit('repl: eval', editorText, (code, error) => {
            if (!error) {
                state.shareConfirm = { code: editorText }
                emitter.emit('render')
              } else {
                console.warn(error)
              }
        })
        // repl.eval(editor.getValue(), (code, error) => {
        //   //  console.log('evaluated', code, error)
         
        // })
      })

      emitter.on('gallery: share confirm', function (name) {
        if (!state.shareConfirm) return
        sketches.shareSketch(state.shareConfirm.code, state.hydra, name || '')
        state.shareConfirm = null
        emitter.emit('render')
      })

      emitter.on('gallery: share cancel', function () {
        state.shareConfirm = null
        emitter.emit('render')
      })

      emitter.on('gallery:showExample', () => {
        const editor = state.editor.editor
        emitter.emit('clear all')
        sketches.setRandomSketch()
        emitter.emit('repl: eval', sketches.code)
        editor.setValue(sketches.code)
       // repl.eval(editor.getValue())
      })
}
