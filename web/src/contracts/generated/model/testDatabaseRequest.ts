
export interface TestDatabaseRequest {
  driver?: string;
  path?: string;
  dsn?: string;
  host?: string;
  port?: number;
  database?: string;
  username?: string;
  password?: string;
  ssl_mode?: string;
  timezone?: string;
  /**
     * @minimum 0
     * @nullable
     */
  max_open_conns?: number | null;
  /**
     * @minimum 0
     * @nullable
     */
  max_idle_conns?: number | null;
}
