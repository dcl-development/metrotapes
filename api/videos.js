import { allowVideosRequest } from '../server/videosGuard.js'
import {
  VIDEOS_SHORT_CACHE_CONTROL,
  getPlaylistConfig,
  loadPlaylistVideos,
  videosCacheControl,
} from '../server/youtubePlaylist.js'

export default async function handler(req, res) {
  const guard = allowVideosRequest(req)
  if (!guard.ok) {
    if (guard.status === 405) res.setHeader('Allow', 'GET')
    if (guard.status === 429) res.setHeader('Retry-After', '60')
    return res.status(guard.status).json(guard.body)
  }

  try {
    const result = await loadPlaylistVideos(getPlaylistConfig(process.env))

    res.setHeader('Cache-Control', videosCacheControl(result))
    return res.status(result.status).json(result.body)
  } catch (error) {
    console.error('videos api', error)
    res.setHeader('Cache-Control', VIDEOS_SHORT_CACHE_CONTROL)
    return res.status(500).json({
      detail: error?.message || 'Could not load videos.',
    })
  }
}
