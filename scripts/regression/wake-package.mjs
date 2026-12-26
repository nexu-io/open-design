import { installer } from './package.mjs';
if (!process.env.OD_WAKE_ID || process.platform !== 'win32') throw Error('Expected Windows wake fixture');
await installer('win32-x64', false, true, process.env.OD_WAKE_ID);
