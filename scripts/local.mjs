// `npm run local`: start the server with .env if present.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
const args = [...(existsSync('.env') ? ['--env-file=.env'] : []), 'server/index.mjs'];
spawn(process.execPath, args, { stdio: 'inherit' }).on('exit', (c) => process.exit(c ?? 0));
