import type { SetupTokenParameter } from './setupTokenParameter.ts';

export type ApplySetupDatabaseHeaders = {
  /** Required when the server is configured with a setup token; otherwise only direct loopback setup access is permitted. */
  'X-Setup-Token'?: SetupTokenParameter;
};
