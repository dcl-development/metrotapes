/** One in-flight request shared by the kiosk and the video page. Cleared again on error so a retry refetches. */
let catalogPromise = null

const VIDEO_ID = /^[\w-]{6,}$/

export function isVideoId(videoId) {
  return typeof videoId === 'string' && VIDEO_ID.test(videoId)
}

export function youtubeThumb(videoId) {
  if (!isVideoId(videoId)) return ''
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`
}

async function fetchCatalog() {
  try {
    const response = await fetch('/api/videos')
    const data = await response.json().catch(() => ({}))
    if (!response.ok) {
      return {
        status: 'error',
        data: [],
        detail: data.detail || `Could not load videos (${response.status}).`,
      }
    }
    if (!data.videos?.length) {
      return {
        status: 'empty',
        data: [],
        detail: data.detail || 'No videos to show.',
      }
    }
    return { status: 'ready', data: data.videos, detail: '' }
  } catch (error) {
    return {
      status: 'error',
      data: [],
      detail: error?.message || 'Could not load videos.',
    }
  }
}

export function loadVideoCatalog() {
  if (!catalogPromise) {
    const request = fetchCatalog()
    catalogPromise = request
    // Share the request while it is in flight, but never keep a failure: a
    // dropped connection on the first visit must not stick until reload.
    request.then((entry) => {
      if (entry.status === 'error' && catalogPromise === request) catalogPromise = null
    })
  }
  return catalogPromise
}

export function resetVideoCatalogForTests() {
  catalogPromise = null
}
