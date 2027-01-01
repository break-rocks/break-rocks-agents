#!/usr/bin/env node
// The bin of the kit: breakrocks-visit-routes plan … (src/cli.ts).
import { main } from './cli.js';

main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (error: Error) => { process.stderr.write(`${error.message}\n`); process.exitCode = 2; });
