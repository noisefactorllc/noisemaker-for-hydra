export function matchesGeometry (frame, size) {
  return Boolean(frame && size && frame.width === size.width && frame.height === size.height &&
    frame.channels === size.width * size.height * 4)
}

// Compare only real readbacks at the requested size. Two matching smaller
// textures would otherwise count as exact even though neither was requested.
export function compareFrames (authority, port, size) {
  for (const [side, frame] of [['authority', authority], ['port', port]]) {
    const width = frame?.width
    const height = frame?.height
    const channels = frame?.data?.length
    if (!Array.isArray(frame?.data) || !matchesGeometry({ width, height, channels }, size)) {
      return {
        status: 'FAIL',
        reason: `${side} captured ${width}x${height} with ${channels} RGBA channels; expected ${size.width}x${size.height} with ${size.width * size.height * 4}`
      }
    }
  }
  const ad = authority.data; const pd = port.data
  let maxDiff = 0; let unequal = 0
  for (let i = 0; i < ad.length; i++) {
    const d = Math.abs(ad[i] - pd[i])
    if (d !== 0) { unequal++; if (d > maxDiff) maxDiff = d }
  }
  const exact = unequal === 0
  return {
    status: exact ? 'EXACT' : (maxDiff <= 2 ? 'TOLERANCE' : 'FAIL'),
    exact, maxDiff, unequalChannels: unequal,
    width: authority.width, height: authority.height, channels: ad.length
  }
}
