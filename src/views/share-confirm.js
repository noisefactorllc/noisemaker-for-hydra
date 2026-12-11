import html from 'choo/html'

// In-app sketch-share confirmation. This replaces the legacy built-in
// prompt() dialog with the same interaction: the irreversible-public-post
// warning, a name entry field, and explicit confirm and cancel actions.
export default function shareConfirm (state, emit) {
  if (!state.shareConfirm) return html`<div></div>`

  const confirmShare = () => {
    const input = document.getElementById('share-name-input')
    emit('gallery: share confirm', input ? input.value : '')
  }
  const cancelShare = () => emit('gallery: share cancel')

  return html`<div class="share-confirm-backdrop" style="position:fixed;top:0;right:0;bottom:0;left:0;background:rgba(0,0,0,0.7);display:flex;align-items:center;justify-content:center;z-index:1000" role="presentation">
    <div role="dialog" aria-modal="true" aria-labelledby="share-confirm-title" style="background:#111;color:#fff;padding:24px;max-width:480px;width:90%;border:1px solid #666;font-family:sans-serif">
      <h2 id="share-confirm-title" style="margin:0 0 12px 0">HYDRA SKETCH GALLERY</h2>
      <p style="margin:0;white-space:pre-line;line-height:1.5">
🎨 Add your sketch to the gallery of hydra sketches at https://botsin.space/@hydra.
✍️ Type your name, mastodon handle, or a short description below, and then press 'Share' to publish.
‼️ Make sure you are ready to share - there is no undo button!
💖 Thank you for sharing! You are also warmly invited to join the live coding server on the fediverse at https://social.toplap.org/.</p>
      <form onsubmit=${(e) => { e.preventDefault(); confirmShare() }}>
        <label for="share-name-input" style="display:block;margin-top:12px">Name, mastodon handle, or a short description</label>
        <input id="share-name-input" type="text" style="width:100%;box-sizing:border-box;padding:8px;margin-top:4px" />
        <div style="margin-top:12px;display:flex;gap:8px;justify-content:flex-end">
          <button type="button" id="share-cancel-button" onclick=${cancelShare}>Cancel</button>
          <button type="submit" id="share-confirm-button">Share</button>
        </div>
      </form>
    </div>
  </div>`
}
