
import * as kodi from './src/kodi.ts';
const eps = await kodi.episodes(97, 8, { timeoutMs: 60000 });
console.log('S8_TAIL:', JSON.stringify(eps.slice(-8).map(e=>({season:e.season, episode:e.episode, label:e.label})), null, 1));
