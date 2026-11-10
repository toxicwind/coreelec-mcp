
import * as trakt from './src/trakt.ts';
import * as kodi from './src/kodi.ts';
// Direct boxCreds test
try {
  const c = await trakt.creds({ timeoutMs: 60000 });
  console.log('CREDS:', JSON.stringify({client: c.client?.slice(0,6), secret: c.secret?.slice(0,6), token: c.token?.slice(0,8), user: c.user, expires: c.expires}, null, 1));
} catch (e) { console.log('CREDS_ERR:', String(e).slice(0,400)); }
