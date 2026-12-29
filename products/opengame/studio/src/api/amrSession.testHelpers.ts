// Keep the fixture endpoints independent of the production client's URL construction.
const auth = new URL('https://amr.example.test/api/auth/');
export const amrTestOrigin = auth.origin;
export const resolveUrl = new URL('account/resolve', auth).href;
export const signoutUrl = new URL('sign-out', auth).href;
