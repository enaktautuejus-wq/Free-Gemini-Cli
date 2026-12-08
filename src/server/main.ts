import { startServer } from './index.js';

const portArg = process.argv.indexOf('--port');
startServer(portArg !== -1 ? Number(process.argv[portArg + 1]) : undefined);
