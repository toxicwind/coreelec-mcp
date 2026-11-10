
import * as kodi from './src/kodi.ts';
// get ALL seasons, take the max season, list its episodes
const seasons = await kodi.seasons(97, { timeoutMs: 60000 });
const nums = (seasons||[]).map(x => typeof x === 'number' ? x : x?.season).filter(n => typeof n === 'number');
const maxS = Math.max(...nums);
console.log('MAXSEASON:', maxS);
const eps = await kodi.episodes(97, maxS, { timeoutMs: 60000 });
console.log('EPS:', JSON.stringify(eps.map(e=>({season:e.season, episode:e.episode, label:e.label})), null, 1));
