
import * as kodi from './src/kodi.ts';
const eps = await kodi.episodes(97, 8, { timeoutMs: 120000 });
console.log('S8_ALL:', JSON.stringify(eps.map(e=>({season:e.season, episode:e.episode, label:e.label})), null, 1));
