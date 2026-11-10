
import * as kodi from './src/kodi.ts';
const r = await kodi.playByShow('The Drew Carey Show', 8, 8, { timeoutMs: 60000 }, { pollSeconds: 60 });
console.log('PLAY:', JSON.stringify(r, null, 1));
