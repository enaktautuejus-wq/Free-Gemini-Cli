#!/usr/bin/env node
import { startServer } from '../dist/server/index.js';

const portArg = process.argv.indexOf('--port');
startServer(portArg !== -1 ? Number(process.argv[portArg + 1]) : undefined);
