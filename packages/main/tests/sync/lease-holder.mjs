import process from 'node:process';
import { acquireLease } from '../../src/sync/vault-lease.ts';
const lease = acquireLease(process.argv[2]);
process.on('message', () => lease.release());
process.send(lease.ownerToken);
