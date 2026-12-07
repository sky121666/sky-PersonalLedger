
export interface SetupDatabaseStatus {
  driver: string;
  path: string;
  dsn_configured: boolean;
  max_open_conns: number;
  max_idle_conns: number;
}
