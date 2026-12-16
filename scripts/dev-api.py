from pathlib import Path
import os, shlex, socket, json, subprocess, time, urllib.request, sqlite3

root = Path(__file__).resolve().parents[1]
backend = root / 'backend'
out = root / 'output/dev'
runtime = backend / 'data/development'
with socket.socket() as check:
    if check.connect_ex(('127.0.0.1', 30551)) == 0:
        raise SystemExit('30551 已在运行，请复用当前后端；未启动第二个实例。')
binary = out / 'ledger-server'
if not (runtime / 'ledger.db').is_file():
    raise SystemExit('Existing Demo database missing; refusing to create a new ledger.')
sources = [backend / 'go.mod', backend / 'go.sum']
for directory in ('cmd/server', 'internal', 'pkg'):
    sources.extend(p for p in (backend / directory).rglob('*.go') if not p.name.endswith('_test.go'))
if not binary.is_file() or any(p.stat().st_mtime_ns > binary.stat().st_mtime_ns for p in sources):
    raise SystemExit('Rebuild the API first: (cd backend && go build -o ../output/dev/ledger-server ./cmd/server)')
env = {k:v for k,v in os.environ.items() if not k.startswith('LEDGER_')}
for line in (root / '.env').read_text().splitlines():
    line = line.strip().removeprefix('export ')
    if not line or line.startswith('#') or '=' not in line: continue
    key, raw = line.split('=', 1)
    if key.strip().startswith('LEDGER_'): env[key.strip()] = ' '.join(shlex.split(raw, comments=True))
if len(env.get('LEDGER_JWT_SECRET','')) < 32:
    raise RuntimeError('Existing project signing configuration is missing; no key will be regenerated')
for path in [runtime, runtime/'uploads', runtime/'backups']:
    path.mkdir(parents=True, exist_ok=True)
    os.chmod(path, 0o700)
env.update({
    'LEDGER_SERVER_PORT':'30551',
    'LEDGER_SERVER_WEB_PATH':str(root/'web/dist'),
    'LEDGER_DATABASE_DRIVER':'sqlite',
    'LEDGER_DATABASE_PATH':str(runtime/'ledger.db'),
    'LEDGER_STORAGE_UPLOAD_PATH':str(runtime/'uploads'),
    'LEDGER_STORAGE_BACKUP_PATH':str(runtime/'backups'),
    'LEDGER_SETUP_CONFIG_PATH':str(runtime/'config.yaml'),
})
out.mkdir(parents=True, exist_ok=True)
logpath = out/'api.log'
with logpath.open('a') as log:
    process = subprocess.Popen([str(binary)], cwd=backend, env=env, stdin=subprocess.DEVNULL, stdout=log, stderr=log, start_new_session=True, close_fds=True)
os.chmod(logpath, 0o600)
state = {'pid':process.pid,'port':30551,'database':str(runtime/'ledger.db'),'uploads':str(runtime/'uploads'),'backups':str(runtime/'backups'),'binary':str(binary),'launcher':str(root/'scripts/dev-api.py'),'config_sources':['backend/config.yaml','.env'],'log':str(logpath)}
(out/'api-state.json').write_text(json.dumps(state,indent=2)+'\n')
for attempt in range(120):
    if process.poll() is not None: raise RuntimeError('API exited before readiness; inspect the protected local log')
    try:
        with urllib.request.urlopen('http://127.0.0.1:30551/api/v1/health',timeout=1) as response:
            if response.status == 200: break
    except Exception: time.sleep(.2)
else: raise RuntimeError('API did not become healthy')
with urllib.request.urlopen('http://127.0.0.1:30550/api/v1/health',timeout=5) as response:
    proxy_ok = response.status == 200
with urllib.request.urlopen('http://127.0.0.1:30550/api/v1/auth/status',timeout=5) as response:
    initialized = json.load(response)['data']['initialized']
connection = sqlite3.connect((runtime/'ledger.db').as_uri()+'?mode=ro',uri=True)
connection.execute('PRAGMA query_only=ON')
schema = connection.execute('SELECT MAX(version) FROM schema_migrations').fetchone()[0]
foreign_key_violations = len(connection.execute('PRAGMA foreign_key_check').fetchall())
connection.close()
result = {**state,'health_ok':True,'proxy_ok':proxy_ok,'initialized':initialized,'schema_version':schema,'foreign_key_violations':foreign_key_violations}
(out/'health.json').write_text(json.dumps(result,indent=2)+'\n')
print(json.dumps({'pid':process.pid,'api_port':30551,'health_ok':True,'proxy_ok':proxy_ok,'initialized':initialized,'schema_version':schema,'foreign_key_violations':foreign_key_violations,'runtime':str(runtime)}))
