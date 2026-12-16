import os
from pathlib import Path
import runpy
import shutil
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

SCRIPTS = Path(__file__).resolve().parent


class PreviewTest(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.launcher = self.root / 'scripts/dev-api.py'
        self.launcher.parent.mkdir()
        shutil.copyfile(SCRIPTS / self.launcher.name, self.launcher)
        self.runtime = self.root / 'backend/data/development'
        self.binary = self.root / 'output/dev/ledger-server'

    def launch(self, occupied=False):
        with patch('socket.socket') as socket, patch('subprocess.Popen') as start, \
                patch.dict(os.environ, {'LEDGER_SERVER_PORT': '1', 'LEDGER_DATABASE_PATH': 'other'}):
            check = socket.return_value.__enter__.return_value
            check.connect_ex.return_value = 0 if occupied else 61
            start.side_effect = StopIteration
            try:
                runpy.run_path(str(self.launcher))
            finally:
                check.connect_ex.assert_called_once_with(('127.0.0.1', 30551))
                self.start = start

    def test_occupied_port_and_missing_data_fail_before_setup(self):
        with self.assertRaisesRegex(SystemExit, '30551'):
            self.launch(occupied=True)
        self.start.assert_not_called()
        with self.assertRaisesRegex(SystemExit, 'database'):
            self.launch()
        self.start.assert_not_called()
        self.assertFalse(self.runtime.exists())

    def test_stale_binary_and_demo_paths(self):
        self.runtime.mkdir(parents=True)
        db = self.runtime / 'ledger.db'
        db.write_bytes(b'existing')
        self.binary.parent.mkdir(parents=True)
        self.binary.touch()
        source = self.root / 'backend/internal/example.go'
        source.parent.mkdir()
        for path in [source, self.root / 'backend/go.mod', self.root / 'backend/go.sum']:
            path.touch()
        os.utime(self.binary, (1, 1))
        with self.assertRaisesRegex(SystemExit, 'go build'):
            self.launch()
        self.start.assert_not_called()
        self.binary.touch()
        (self.root / '.env').write_text('LEDGER_JWT_SECRET=' + 'x' * 32)
        with self.assertRaises(StopIteration):
            self.launch()
        args, kwargs = self.start.call_args
        self.assertEqual(args[0], [str(self.binary)])
        self.assertEqual(kwargs['cwd'], self.root / 'backend')
        env = kwargs['env']
        self.assertEqual(env['LEDGER_SERVER_PORT'], '30551')
        self.assertEqual(env['LEDGER_DATABASE_DRIVER'], 'sqlite')
        for key, name in [('DATABASE_PATH', 'ledger.db'), ('STORAGE_UPLOAD_PATH', 'uploads'),
                          ('STORAGE_BACKUP_PATH', 'backups'), ('SETUP_CONFIG_PATH', 'config.yaml')]:
            self.assertEqual(env['LEDGER_' + key], str(self.runtime / name))
        self.assertEqual(db.read_bytes(), b'existing')

    def test_isolated_suites_require_opt_in(self):
        for client in ('web', 'mobile'):
            result = subprocess.run(['/bin/bash', str(SCRIPTS / f'verify-{client}-e2e.sh')],
                                    env={'PATH': '/usr/bin:/bin'}, capture_output=True, text=True)
            self.assertEqual(result.returncode, 2)
            self.assertIn('LEDGER_ALLOW_ISOLATED_E2E', result.stderr)


if __name__ == '__main__':
    unittest.main()
