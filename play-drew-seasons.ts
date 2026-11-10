
import * as kodi from './src/kodi.ts';
const tmdb = 97;
const seasons = await kodi.seasons(tmdb, { timeoutMs: 60000 });
console.log('SEASONS:', JSON.stringify(seasons, null, 1));
// get the last season episodes
const nums = (seasons||[]).map(x => typeof x === 'number' ? x : x?.season).filter(n => typeof n === 'number');
console.log('NUMS:', JSON.stringify(nums));
