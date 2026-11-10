
import * as kodi from './src/kodi.ts';
// Kodi's JSON-RPC can list plugin episodes if they were scanned; also check recent playback via VideoLibrary.GetEpisodes from the sqlite directly
// The box-side truth: query Kodi's 'files' recent via JSON-RPC RPC 'VideoLibrary.GetRecentlyAddedEpisodes' / 'Playlist'
const recent = await kodi.rpc('VideoLibrary.GetEpisodes', { properties: ['season','episode','title','playcount','lastplayed'], sort: { method: 'lastplayed' }, limits: { start: 0, end: 20 } }, { timeoutMs: 60000 }).catch(e => ({ error: String(e) }));
console.log('RECENT:', JSON.stringify(recent, null, 1).slice(0, 1500));
