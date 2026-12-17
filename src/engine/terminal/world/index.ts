/** The simulated machine: slice types, defaults and pure helpers (one module per slice). */
export type * from './types.ts';
export { createWorld, LAB_NOW, type WorldOverrides } from './defaults.ts';
export * as env from './env.ts';
export * as procs from './procs.ts';
export * as services from './services.ts';
export * as system from './system.ts';
export * as net from './net.ts';
export * as remote from './remote.ts';
export * as git from './git.ts';
export * as packages from './packages.ts';
export * as containers from './containers.ts';
export * as archive from './archive.ts';
