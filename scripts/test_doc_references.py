import json
from pathlib import Path
import re
import subprocess
import unittest
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]


class DocumentReferences(unittest.TestCase):
    def test_relative_links(self):
        paths = subprocess.check_output(['git', 'ls-files', '-z', '--', '*.md'], cwd=ROOT)
        for name in paths.decode().split('\0'):
            path = ROOT / name
            if not path.is_file() or path.is_symlink():
                continue
            for n, line in enumerate(path.read_text().splitlines(), 1):
                for href in re.findall(r'\]\(([^)\s]+)\)', line):
                    url = urlsplit(href)
                    if url.scheme or url.netloc or not url.path or url.path.startswith('/'):
                        continue
                    target = path.parent / unquote(url.path)
                    self.assertTrue(target.exists(), f'{name}:{n} links to missing {href}')

    def test_pnpm_checks_in_active_guides(self):
        scripts = json.loads((ROOT / 'web/package.json').read_text())['scripts']
        command = re.compile(r'\bpnpm (?:--dir web )?(?:run )?((?:verify|contracts):[\w:-]+)')
        for name in ('README.md', 'CONTRIBUTING.md', 'docs/development/clients.md',
                     'docs/development/web-loading.md', 'docs/development/dependency-security.md'):
            for script in command.findall((ROOT / name).read_text()):
                self.assertIn(script, scripts, f'{name} references missing script {script}')


if __name__ == '__main__':
    unittest.main()
