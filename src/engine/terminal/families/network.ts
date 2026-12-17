/**
 * Family: network — owner: network-family engineer.
 * Skills: net.ip, net.ping, net.route, net.ports, net.port-test, net.dns, net.hosts, http.download,
 * http.headers, http.cert, http.checksum, ssh.connect, ssh.keygen, ssh.copy, ssh.config.
 * Commands per dialect in `network/posix.ts`, `network/pwsh.ts`, `network/cmd.ts`; the tools themselves
 * live in `network/{netcmds,dns,http,crypto,ssh}.ts`. Goal checks and truths in `network/checks.ts`.
 */
import { NETWORK_CHECKS, NETWORK_TRUTHS } from './network/checks.ts';
import { networkCmd } from './network/cmd.ts';
import { networkPosix } from './network/posix.ts';
import { networkPwsh } from './network/pwsh.ts';
import type { CommandFamily } from './types.ts';

export const networkFamily: CommandFamily = {
  id: 'network',
  owner: 'network-family engineer',
  skills: ['net.', 'http.', 'ssh.'],
  posix: networkPosix,
  pwsh: networkPwsh,
  cmd: networkCmd,
  checks: NETWORK_CHECKS,
  truths: NETWORK_TRUTHS,
};
