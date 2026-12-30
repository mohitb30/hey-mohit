// The part that is packed into Mohit.app. It only starts the code in ~/.jugaad/code.
// macOS ties the permissions you give to this small app, so updates to the code do not lose them.
import { app, dialog } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const main = path.join(process.env.JUGAAD_HOME || path.join(os.homedir(), '.jugaad'), 'code/desktop/main.mjs');
const fail = (title, text) => app.whenReady().then(() => { dialog.showErrorBox(title, text); app.quit(); });
// Waiting here lets the code set itself up before the app counts as started.
if (fs.existsSync(main)) try { await import(pathToFileURL(main).href); } catch (e) { console.error(e); fail('Mohit could not start', `Run the installer again.\n\n${e.message}`); }
else fail('Mohit is not fully installed', 'Open "Start Mohit.command" in the jugaad folder again.');
