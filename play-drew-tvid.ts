
import * as kodi from './src/kodi.ts';
const shows = await kodi.rpc('VideoLibrary.GetTVShows', { properties: ['title'], limits: { start: 0, end: 100 } }, { timeoutMs: 60000 });
const drew = (shows?.tvshows||[]).filter(s => /drew carey/i.test(s.title||''));
console.log('SHOWS:', JSON.stringify(drew, null, 1));
