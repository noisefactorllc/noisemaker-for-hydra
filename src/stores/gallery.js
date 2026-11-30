import request from 'superagent'
import examples from './examples.json'
const sketches = []

const license = `// licensed with CC BY-NC-SA 4.0 https://creativecommons.org/licenses/by-nc-sa/4.0/`

export default class Gallery {
  constructor(callback, state, emitter) {
    this.sketches = []
    this.examples = []
    this.current = null
    this.code = null
    this.exampleIndex = null
    this.state = state
    this.emitter = emitter
    this.serverURL = this.state.serverURL === null ? '' : this.state.serverURL
    // request.get('/sketches').end((err, res) => {
    //   console.log('got sketches', res.text, err)
    //   if(err) {
    //     console.log('err getting sketches', err)
    //   } else {
    //     this.sketches = JSON.parse(res.text)
    //   }

    this.examples = examples
    this.setSketchFromURL(window.location.search, callback)
    //  callback(this.code, this.foundSketch)
    // })
    this._onPopstate = (event) => {
      this.setSketchFromURL(window.location.search, callback)
      // console.log("location: " + document.location + ", state: " + JSON.stringify(event.state));
    }
    window.addEventListener('popstate', this._onPopstate)
    this.setRandomSketch = this.setRandomSketch.bind(this)
  }

  dispose() {
    if (this._onPopstate && typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('popstate', this._onPopstate)
      this._onPopstate = null
    }
  }

  clear() {
    this.current = null
    this.code = null
    //this.exampleIndex = null
    let newurl = window.location.protocol + '//' + window.location.host + window.location.pathname
    window.history.pushState({ path: newurl }, '', newurl)
    this.url = newurl
  }

  
  setSketchFromURL(path = window.location.search, callback) {
    let searchParams = new URLSearchParams(path)
    this.searchParams = searchParams
    let base64Code = searchParams.get('code')
    //  if(!base64Code) base64Code = searchParams.get('id') // backwards compatibility with earlier form of naming. id is now called code
    let sketch_id = searchParams.get('sketch_id')
    let showCode = searchParams.get('showCode') || searchParams.get('show-code') // backwards compatibility with earlier form of naming.
    
    console.log('code is', base64Code)
    let code = ''
    //console.log("id", sketch_id, "code", base64Code)

    // boolean to determine whether a sketch was found based on the URL, either through looking through the database or rendering the code
    this.foundSketch = false
    // if contains a sketch id, set sketch from id
    if (sketch_id) {
      var sketch = this.getExampleById(sketch_id)
      if (sketch) {
        // console.log('found', sketch)
        this.setSketch(sketch)
        callback(this.code, false)
      } else {
        request
          // .get('/sketchById')
          .get(`${this.state.serverURL}/sketchById`)
          .query({ sketch_id: sketch_id })
          .end((err, res) => {
            // console.log('got sketches', res.text, err)
            if (err) {
              console.log('err getting sketches', err)
              this.setSketchFromCode(base64Code, callback)
            } else {
              this.sketches = JSON.parse(res.text)
              if (this.sketches.length > 0) {
                this.setSketch(this.sketches[0])
                //this.code = this.decodeBase64(this.sketches[0].code)
                this.foundSketch = true
                callback(this.code, this.foundSketch)
              } else {
                this.setSketchFromCode(base64Code, callback)
              }
            }
          })
      }

    } else {
      this.setSketchFromCode(base64Code, callback)
    }
    if (showCode === 'false') {
      this.emitter.emit('ui: hide all')
      this.emitter.emit('ui: hide info')
    }
    //
    //   // console.log('found ', sketch)
    //   // if(sketch) {
    //   //   this.setSketch(sketch)
    //   //   this. = true0
    //   // } else if (base64Code){
    //   //   this.code = this.decodeBase64(base64Code)
    //   //   this.foundSketch = true
    //   // } else {
    //   //   console.log('id not found', sketch_id)
    //   //   this.setRandomSketch()
    //   // }
    //
    // // // backwards combaitbility with earlier shareable URLS
    // } else {
    //
    //   if (base64Code) {
    //     this.code = this.decodeBase64(base64Code)
    //     this.foundSketch = true
    //   } else {
    //     this.setRandomSketch()
    //   }
    // }
  }

  setSketchFromCode(base64Code, callback) {
    if (base64Code) {
      const decoded = this.decodeBase64(base64Code)
      if (decoded !== null) {
        this.code = decoded
        this.foundSketch = true
      } else {
        this.setRandomSketch()
      }
    } else {
      this.setRandomSketch()
    }
    callback(this.code, this.foundSketch)
  }

  saveImage() {

  }

  setToURL(params) {
    //       console.log(base64)
    // console.log('params', params)
    // keep code in url for backwards compatibility / compatibility between local and public versions
    this.searchParams.delete('sketch_id')
    this.searchParams.delete('code')
    let url_params
    if (params.sketch_id) {
      url_params = `sketch_id=${params.sketch_id}`
      this.searchParams.append('sketch_id', params.sketch_id)
    } else {
      url_params = `sketch_id=${params.sketch_id}&code=${params.code}`
      this.searchParams.append('sketch_id', params.sketch_id)
      this.searchParams.append('code', params.code)
    }

    let newurl = window.location.protocol + '//' +
      window.location.host + window.location.pathname + '?' + this.searchParams.toString()
    window.history.replaceState({ path: newurl }, '', newurl)
    this.url = newurl
  }

  encodeBase64(text) {
    return btoa(encodeURIComponent(text))
  }
  decodeBase64(base64Code) {
    try {
      return decodeURIComponent(atob(base64Code))
    } catch (error) {
      console.warn('Invalid base64 code in URL:', error)
      return null
    }
  }

  setSketch(sketch) {
    let code = this.decodeBase64(sketch.code)
    if (code === null) {
      this.setRandomSketch()
      return
    }
    if (code.indexOf(license) < 0)
      code =
        `${license}
${code}
`
    this.code = code
    this.current = sketch
    //  this.setToURL('sketch_id', sketch._id)
    // let params = Object.keys(sketch).map( (key) => {
    //   return {label: key, value: sketch[key]}
    // })
    this.setToURL(sketch)
  }

  setRandomSketch() {
    const frequency = 2 + Math.floor(Math.pow(10, Math.random() * 2))
    const red = Math.random().toFixed(2)
    const green = Math.random().toFixed(2)
    const blue = Math.random().toFixed(2)
    const angle = Math.random().toFixed(2)
    this.current = null
    this.code = `search hydra
hydraOsc(frequency: ${frequency}, sync: 0.1, offset: 0)
  .color(r: ${red}, g: ${green}, b: ${blue}, a: 1)
  .rotate(angle: ${angle}, speed: 0)
  .write(o0)`
  }

  // shares via twitter
  shareSketch(code, hydra, name) {
    this.saveSketch(code, (err) => {
      if (err || !this.current || !this.current.sketch_id) return
      if (!hydra || typeof hydra.getScreenImage !== 'function') return
      const sketchId = this.current.sketch_id
      const shareUrl = this.url
      console.log("URL is", shareUrl, 'sketch is', this.current)
      hydra.getScreenImage((img) => {
        if (!img) return
        request
          // .post('/image')
          .post(`${this.state.serverURL}/image`)
          .attach('previewImage', img)
          .query({
            url: shareUrl,
            sketch_id: sketchId,
            name: name
          })
          // .send({
          //   code: base64
          // })
          //  .query(query)
          .end((err, res) => {
            if (err) {
              console.log('error postingimage', err)
            } else {
              console.log('image response', res.text)
              //  self.setToURL([ { label: 'sketch_id', value: res.text}, {label: 'code', value: base64} ])

            }
          })
        // var oReq = new XMLHttpRequest();
        // oReq.open("POST", "https://localhost:8000/image", true);
        // oReq.onload = function (oEvent) {
        //   // Uploaded.
        //   console.log("uploaded", oEvent)
        // };
        // oReq.send(img);
        //  console.log('got image', img)
      })
    })
  }

  saveSketch(code, callback) {
    let self = this
    //console.log('saving in gallery', code)
    let base64 = this.encodeBase64(code)
    //  console.log('code is', base64)

    let query = {
      code: base64,
      parent: this.current ? this.current.sketch_id : null
    }

    console.log('saving in gallery', query)
    request
      // .post('/sketch')
      .post(`${this.state.serverURL}/sketch`)
      // .send({
      //   code: base64
      // })
      .query(query)
      .end((err, res) => {
        if (err) {
          console.log('error posting sketch', err)
          if (callback) callback(err)
        } else {
          console.log('response', res.text)
          //  self.setToURL([ { label: 'sketch_id', value: res.text}, {label: 'code', value: base64} ])
          self.setSketch({
            sketch_id: res.text,
            code: base64
          })
          if (callback) callback(null)
        }
      })
  }

  saveLocally(code) {
    let base64 = this.encodeBase64(code)

    this.searchParams.delete('sketch_id')
    this.searchParams.delete('code')

    this.searchParams.append('code', base64)
    // keep code in url for backwards compatibility / compatibility between local and public versions
    var url_params = this.searchParams.toString()

    let newurl = window.location.protocol + '//' +
      window.location.host + window.location.pathname + '?' + url_params
    window.history.pushState({ path: newurl }, '', newurl)
    this.url = newurl
  }

  getExampleById(id) {
    //console.log('looking for', id, this.examples, this.sketches)
    var sketches = this.examples.filter((sketch) => sketch.sketch_id === id)
    if (sketches.length <= 0) sketches = this.sketches.filter((sketch) => sketch.sketch_id === id)
    return sketches[0]
  }
}
