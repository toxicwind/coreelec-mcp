
import * as kodi from './src/kodi.ts';
const eps = await kodi.episodes(97, 9, { timeoutMs: 60000 });
console.log('S9_FULL:', JSON.stringify(eps.map(e=>({season:e.season, episode:e.episode, label:e.label})), null, 1));
