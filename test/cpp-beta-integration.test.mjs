import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const [main, preload, app, html, cpp, workflow, themeCss, packageText] = await Promise.all([
  readFile(new URL('../desktop/main.mjs', import.meta.url), 'utf8'),
  readFile(new URL('../desktop/preload.cjs', import.meta.url), 'utf8'),
  readFile(new URL('../public/app.js', import.meta.url), 'utf8'),
  readFile(new URL('../public/index.html', import.meta.url), 'utf8'),
  readFile(new URL('../native/windows/ArenaLocalBeta.cpp', import.meta.url), 'utf8'),
  readFile(new URL('../.github/workflows/windows-release.yml', import.meta.url), 'utf8'),
  readFile(new URL('../public/desktop-theme.css', import.meta.url), 'utf8'),
  readFile(new URL('../package.json', import.meta.url), 'utf8'),
]);
const packageJson = JSON.parse(packageText);

test('C++ beta Settings handoff is wired through a trusted Windows x64 Electron IPC method', () => {
  assert.match(html, /id="launchCppBetaBtn"/);
  assert.match(app, /els\.launchCppBetaBtn\.addEventListener\('click', launchCppBeta\)/);
  assert.match(preload, /launchCppBeta: invoke\('arena:launch-cpp-beta'\)/);
  assert.match(main, /ipcMain\.handle\('arena:launch-cpp-beta'/);
  assert.match(main, /assertTrustedUiEvent\(event\);\s*return launchCppBetaWindow\(\);/);
  assert.match(main, /process\.platform !== 'win32' \|\| process\.arch !== 'x64'/);
  assert.match(main, /Stop the remote connection before opening the limited C\+\+ beta/);
  assert.match(app, /Wait for active Arena requests to finish before opening the limited beta/);
  assert.match(main, /stdio: 'ignore'/);
  assert.match(main, /mainWindow\.hide\(\)/);
  assert.match(main, /mainWindow\.show\(\);\s*mainWindow\.focus\(\)/);
  assert.match(main, /path\.dirname\(process\.execPath\), 'ArenaLocalBeta\.exe'/);
  assert.match(main, /process\.resourcesPath, 'native', 'windows', 'ArenaLocalBeta\.exe'/);
  assert.doesNotMatch(main, /cpp-beta-workspace/);
  assert.doesNotMatch(main, /'--workspace-file'/);
  assert.match(cpp, /does not change Electron's Arena access scope/);
});

test('Windows package and release workflow include the compiled native beta', () => {
  assert.equal(packageJson.build.win.extraFiles[0].from, 'native/windows/ArenaLocalBeta.exe');
  assert.equal(packageJson.build.win.extraFiles[0].to, 'ArenaLocalBeta.exe');
  assert.match(packageJson.scripts['dist:win'], /npm run build:cpp:win/);
  assert.match(workflow, /npm run dist:win/);
  assert.match(workflow, /release\/win-unpacked\/ArenaLocalBeta\.exe/);
  assert.match(workflow, /Start-Process -FilePath \$beta/);
  assert.match(workflow, /name: ArenaLocalBeta/);
  assert.match(workflow, /release\/ArenaLocalBeta\.exe\.sha256/);
  assert.match(cpp, /int WINAPI wWinMain/);
  assert.match(cpp, /kMaxPreviewBytes = 256 \* 1024/);
  assert.match(cpp, /FILE_FLAG_OPEN_REPARSE_POINT/);
  assert.match(cpp, /ES_READONLY/);
  assert.match(cpp, /isProtectedWorkspaceName\(name, directory\)/);
  assert.match(cpp, /No writes or shell commands run in this beta/);
});

test('new persisted themes are available to Electron and the native C++ beta', () => {
  for (const [id, label] of [['violet', 'Violet night'], ['forest', 'Forest dusk'], ['amber', 'Warm amber']]) {
    assert.match(html, new RegExp(`<option value="${id}">${label}<\\/option>`));
    assert.match(themeCss, new RegExp(`data-appearance="${id}"`));
    assert.match(cpp, new RegExp(`L"${id}"`));
  }
  assert.match(app, /'arena', 'violet', 'forest', 'amber', 'high-contrast'/);
});
