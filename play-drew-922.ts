
import * as kodi from './src/kodi.ts';
const r = await kodi.playByShow('The Drew Carey Show', 9, 22, { timeoutMs: 60000 }, { pollSeconds: 60 });
console.log('PLAY:', JSON.stringify(r, null, 1));
