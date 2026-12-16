import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const glob = require('glob');
const repositoryRoot = fileURLToPath(new URL('../', import.meta.url));
const packageJson = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const packageLock = JSON.parse(await readFile(new URL('../package-lock.json', import.meta.url), 'utf8'));
const releaseWorkflow = await readFile(new URL('../.github/workflows/windows-release.yml', import.meta.url), 'utf8');
const windowsInstallerInclude = await readFile(new URL('../scripts/windows-installer.nsh', import.meta.url), 'utf8');
const windowsRuntimeInstaller = await readFile(new URL('../scripts/install-openai-tunnel-runtime.ps1', import.meta.url), 'utf8');
const pagesWorkflow = await readFile(new URL('../.github/workflows/pages.yml', import.meta.url), 'utf8');
const siteHtml = await readFile(new URL('../site/index.html', import.meta.url), 'utf8');
const downloadPage = await readFile(new URL('../site/download.html', import.meta.url), 'utf8');
const changelogPage = await readFile(new URL('../site/changelog.html', import.meta.url), 'utf8');
const siteScript = await readFile(new URL('../site/site.js', import.meta.url), 'utf8');
const legacyPagesRedirect = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const agentGuide = (await readFile(new URL('../site/agents.md', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const readme = (await readFile(new URL('../README.md', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const desktopMain = await readFile(new URL('../desktop/main.mjs', import.meta.url), 'utf8');
const desktopUi = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
const desktopTheme = await readFile(new URL('../public/desktop-theme.css', import.meta.url), 'utf8');
const desktopAppJs = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
const desktopPreload = await readFile(new URL('../desktop/preload.cjs', import.meta.url), 'utf8');
const remoteApi = await readFile(new URL('../src/remote-api.mjs', import.meta.url), 'utf8');
const webTools = await readFile(new URL('../src/web-tools.mjs', import.meta.url), 'utf8');
const localTools = await readFile(new URL('../src/local-tools.mjs', import.meta.url), 'utf8');
const githubApi = await readFile(new URL('../src/github-api.mjs', import.meta.url), 'utf8');

test('Windows installer artifact name matches the release and Pages download links', () => {
  const expectedInstaller = 'Arena-Local-Setup.exe';
  assert.equal(packageJson.build.win.artifactName, 'Arena-Local-Setup.${ext}');
  assert.ok(releaseWorkflow.includes(`release/${expectedInstaller}`));
  assert.ok(releaseWorkflow.includes(`${expectedInstaller}.sha256`));
  assert.ok(releaseWorkflow.includes('sha256sum release/Arena-Local-Setup.exe'));
  assert.ok(siteHtml.includes(`releases/latest/download/${expectedInstaller}`));
  assert.ok(downloadPage.includes('separate beta download'));
  assert.ok(downloadPage.includes('id="checksumLink"'));
  assert.ok(siteScript.includes(`const installerName = '${expectedInstaller}'`));
});

test('dependency lockfile patches vulnerable versions without breaking legacy minimatch consumers', () => {
  assert.equal(packageJson.overrides?.['cross-spawn'], '7.1.2');
  assert.equal(packageJson.overrides?.['@electron/universal']?.minimatch, '11.0.10');
  assert.equal(packageJson.overrides?.['app-builder-lib']?.minimatch, '11.0.10');
  assert.equal(packageLock.packages['node_modules/cross-spawn']?.version, '7.1.2');
  assert.equal(packageLock.packages['node_modules/app-builder-lib/node_modules/minimatch']?.version, '11.0.10');
  assert.equal(packageLock.packages['node_modules/@electron/universal/node_modules/minimatch']?.version, '11.0.10');
  assert.equal(packageLock.packages['node_modules/glob/node_modules/minimatch']?.version, '3.1.5');
  assert.equal(packageLock.packages['node_modules/dir-compare/node_modules/minimatch']?.version, '3.1.5');
  assert.equal(packageLock.packages['node_modules/filelist/node_modules/minimatch']?.version, '5.1.9');
  assert.deepEqual(glob.sync('package.json', { cwd: repositoryRoot }), ['package.json']);
});

test('Windows installer downloads and verifies the pinned OpenAI tunnel runtime before application installation', () => {
  assert.equal(packageJson.scripts['prepare:openai-runtime'], 'node scripts/prepare-openai-tunnel-runtime.mjs');
  assert.match(packageJson.scripts.dist, /prepare:openai-runtime && electron-builder/);
  assert.doesNotMatch(packageJson.scripts['dist:win'], /prepare:openai-runtime/);
  assert.equal(packageJson.build.extraResources, undefined);
  assert.equal(packageJson.build.win.extraResources, undefined);
  assert.deepEqual(packageJson.build.mac.extraResources, packageJson.build.linux.extraResources);
  assert.equal(packageJson.build.mac.extraResources[0].from, 'build/openai-tunnel-runtime');
  assert.equal(packageJson.build.nsis.include, 'scripts/windows-installer.nsh');
  assert.match(windowsInstallerInclude, /!ifndef BUILD_UNINSTALLER\r?\nFunction StageOpenAiRuntime/);
  assert.ok(windowsInstallerInclude.includes('!macro customInit'));
  assert.ok(windowsInstallerInclude.includes('!macro customPageAfterChangeDir'));
  assert.ok(windowsInstallerInclude.includes('MUI_HEADER_TEXT "OpenAI Secure MCP Tunnel runtime"'));
  assert.ok(windowsInstallerInclude.includes('-StageOnly'));
  assert.ok(windowsInstallerInclude.includes('-StageDirectory "$PLUGINSDIR\\openai-tunnel-runtime"'));
  assert.ok(windowsInstallerInclude.includes('No application files have been installed or replaced.'));
  assert.ok(windowsInstallerInclude.includes('Abort'));
  assert.ok(windowsInstallerInclude.indexOf('!macro customInit') < windowsInstallerInclude.indexOf('!macro customPageAfterChangeDir'));
  assert.ok(windowsInstallerInclude.indexOf('!macro customPageAfterChangeDir') < windowsInstallerInclude.indexOf('!macro customInstall'));
  assert.ok(windowsInstallerInclude.includes('!macro customInstall'));
  assert.ok(windowsInstallerInclude.includes('-InstallStaged'));
  assert.ok(windowsInstallerInclude.includes('-RuntimeDirectory "$INSTDIR\\resources\\openai-tunnel-runtime"'));
  assert.match(windowsRuntimeInstaller, /\$RuntimeVersion = 'v0\.0\.21'/);
  assert.match(windowsRuntimeInstaller, /\$RuntimeSha256 = 'd991623bd171049e2100b402d72af7ebc8edf558051ae8fc924173373d1611a8'/);
  assert.match(windowsRuntimeInstaller, /function Expand-VerifiedArchive/);
  assert.match(windowsRuntimeInstaller, /function Test-ExistingBundle/);
  assert.match(windowsRuntimeInstaller, /Install-StagedRuntime/);
  assert.doesNotMatch(windowsRuntimeInstaller, /^\s*if\s*\([^\r\n]*\)\s+throw\b/m);
  assert.doesNotMatch(windowsRuntimeInstaller, /^\s+-or\b/m);
  assert.doesNotMatch(releaseWorkflow, /prepare:openai-runtime/);
  assert.ok(releaseWorkflow.includes('Validate pinned Windows runtime installer configuration'));
  assert.ok(releaseWorkflow.includes('WindowsPowerShell/v1.0/powershell.exe'));
  assert.ok(releaseWorkflow.includes('$validationExitCode = $LASTEXITCODE'));
  assert.ok(releaseWorkflow.includes('Verify Windows runtime is downloaded during setup, not bundled'));
  assert.ok(releaseWorkflow.includes('Smoke-test silent setup downloads and installs the pinned OpenAI runtime'));
  assert.ok(releaseWorkflow.includes('Silent setup downloaded, verified, and installed OpenAI tunnel-client'));
  assert.ok(releaseWorkflow.includes('npm run dist:win'));
  assert.ok(releaseWorkflow.includes('runtime must be downloaded during setup, not bundled'));
  assert.ok(readme.includes('Windows setup requires internet access to GitHub and its release-asset hosts'));
  assert.ok(changelogPage.includes('stops before replacing application files'));
  assert.ok(desktopMain.includes('inspectOpenAiTunnelRuntimeBundle'));
});

test('desktop control center uses the website electric-blue retro theme', () => {
  assert.ok(desktopUi.includes('href="./desktop-theme.css"'));
  assert.match(desktopTheme, /--electric:\s*#36c7ff/i);
  assert.match(desktopTheme, /font-family:\s*Tahoma, Verdana/);
  assert.match(desktopTheme, /linear-gradient\(180deg, #4fb8ed/);
  assert.match(desktopTheme, /@media \(max-width: 680px\)/);
});

test('desktop app element registry covers all references and matches the HTML', () => {
  const registrySource = desktopAppJs.match(/const els = \{([\s\S]*?)\n\};/);
  assert.ok(registrySource, 'Desktop app should define its DOM element registry.');
  const entries = [...registrySource[1].matchAll(/^\s*(\w+):\s*\$\('#([^']+)'\),?\s*$/gm)];
  const registry = new Map(entries.map(([, name, id]) => [name, id]));
  assert.equal(registry.size, entries.length, 'DOM registry keys should be unique.');

  const referenced = new Set([...desktopAppJs.matchAll(/\bels\.(\w+)/g)].map(([, name]) => name));
  assert.deepEqual([...referenced].filter((name) => !registry.has(name)), [], 'Every els reference must be registered.');
  for (const [name, id] of registry) {
    assert.ok(desktopUi.includes(`id="${id}"`), `DOM element ${name} should exist in the desktop HTML.`);
  }
});

test('updates page shows release publication dates and links to versioned installer downloads', () => {
  const releaseDates = {
    '0.1.29': 'NOV 25, 2026 UTC',
    '0.1.28': 'NOV 25, 2026 UTC',
    '0.1.27': 'NOV 25, 2026 UTC',
    '0.1.26': 'NOV 25, 2026 UTC',
    '0.1.25': 'NOV 25, 2026 UTC',
    '0.1.24': 'NOV 25, 2026 UTC',
    '0.1.23': 'NOV 25, 2026 UTC',
    '0.1.22': 'NOV 25, 2026 UTC',
    '0.1.21': 'DEC 01, 2026 UTC',
    '0.1.20': 'DEC 01, 2026 UTC',
    '0.1.19': 'DEC 01, 2026 UTC',
    '0.1.18': 'DEC 01, 2026 UTC',
    '0.1.17': 'DEC 01, 2026 UTC',
    '0.1.16': 'DEC 01, 2026 UTC',
    '0.1.15': 'DEC 01, 2026 UTC',
    '0.1.14': 'NOV 28, 2026 UTC',
    '0.1.13': 'NOV 27, 2026 UTC',
    '0.1.12': 'NOV 27, 2026 UTC',
    '0.1.11': 'NOV 27, 2026 UTC',
    '0.1.10': 'NOV 27, 2026 UTC',
    '0.1.8': 'NOV 27, 2026 UTC',
    '0.1.7': 'NOV 26, 2026 UTC',
    '0.1.6': 'NOV 26, 2026 UTC',
    '0.1.5': 'NOV 26, 2026 UTC',
    '0.1.4': 'NOV 26, 2026 UTC',
    '0.1.3': 'NOV 25, 2026 UTC',
    '0.1.2': 'NOV 25, 2026 UTC',
    '0.1.1': 'NOV 25, 2026 UTC',
  };
  for (const [version, date] of Object.entries(releaseDates)) {
    const start = changelogPage.indexOf(`<section class="page-section" aria-label="Version ${version} release notes">`);
    assert.notEqual(start, -1, `Updates page should include release notes for ${version}.`);
    const end = changelogPage.indexOf('</section>', start);
    const entry = changelogPage.slice(start, end);
    assert.ok(entry.includes(`<small>${date}</small>`), `${version} should show its actual publication date.`);
    const installerUrl = `https://github.com/lumifaye/ArenaAgent2local/releases/download/v${version}/Arena-Local-Setup.exe`;
    assert.ok(entry.includes(installerUrl), `${version} should link directly to its own installer.`);
  }
});

test('v0.1.17 changelog entry retains the published HTTPS host-navigation update', () => {
  const start = changelogPage.indexOf('<section class="page-section" aria-label="Version 0.1.17 release notes">');
  assert.notEqual(start, -1);
  const end = changelogPage.indexOf('</section>', start);
  const entry = changelogPage.slice(start, end);
  assert.ok(entry.includes('<small>DEC 01, 2026 UTC</small>'));
  assert.ok(entry.includes('https://github.com/lumifaye/ArenaAgent2local/releases/download/v0.1.17/Arena-Local-Setup.exe'));
  assert.doesNotMatch(entry, /UNRELEASED/);
  assert.ok(entry.includes('Remove hostname allowlists from embedded chat navigation'));
  assert.ok(entry.includes('any credential-free HTTPS host on the default port'));
  assert.ok(entry.includes('Retain sender and main-frame validation, Electron sandboxing, disabled Node integration, and HTTPS URL validation'));
});

test('published v0.1.27 release entry and downloads remain intact', () => {
  assert.ok(packageJson.scripts['dist:win'].includes('npm run build:cpp:win'));
  assert.ok(releaseWorkflow.includes('npm run dist:win'));
  assert.ok(releaseWorkflow.includes('name: ArenaLocalBeta'));
  assert.ok(releaseWorkflow.includes('release/ArenaLocalBeta.exe.sha256'));
  assert.equal(packageJson.build.win.extraFiles[0].from, 'native/windows/ArenaLocalBeta.exe');
  assert.equal(packageJson.build.win.extraFiles[0].to, 'ArenaLocalBeta.exe');
  const start = changelogPage.indexOf('<section class="page-section" aria-label="Version 0.1.27 release notes">');
  assert.notEqual(start, -1);
  const end = changelogPage.indexOf('</section>', start);
  const entry = changelogPage.slice(start, end);
  assert.ok(entry.includes('<small>NOV 25, 2026 UTC</small>'));
  assert.doesNotMatch(entry, /UNRELEASED/);
  assert.ok(entry.includes('releases/download/v0.1.27/Arena-Local-Setup.exe'));
  assert.ok(entry.includes('releases/download/v0.1.27/ArenaLocalBeta.exe'));
  assert.ok(entry.includes('upload_file'));
  assert.ok(entry.includes('50 MB'));
  for (const action of ['create_folder', 'copy_file', 'move_file', 'rename_file']) assert.ok(entry.includes(action));
  assert.ok(entry.includes('ten prominent native warnings'));
  assert.ok(entry.includes('activate automatically'));
});

test('current v0.1.29 release adds OpenAI Secure MCP Tunnel with local safety gates', () => {
  assert.equal(packageJson.version, '0.1.29');
  assert.equal(packageLock.version, packageJson.version);
  assert.equal(packageLock.packages[''].version, packageJson.version);
  assert.ok(desktopUi.includes('id="appVersion">v0.1.29</span>'));
  assert.match(readme, /currently `0\.1\.29`; its matching release tag is `v0\.1\.29`/);

  const start = changelogPage.indexOf('<section class="page-section" aria-label="Version 0.1.29 release notes">');
  assert.notEqual(start, -1);
  const end = changelogPage.indexOf('</section>', start);
  const entry = changelogPage.slice(start, end);
  assert.ok(entry.includes('<small>NOV 25, 2026 UTC</small>'));
  assert.ok(entry.includes('releases/download/v0.1.29/Arena-Local-Setup.exe'));
  assert.ok(entry.includes('releases/download/v0.1.29/ArenaLocalBeta.exe'));
  assert.ok(entry.includes('tunnel-client'));
  assert.ok(entry.includes('loopback-only MCP server'));
  assert.ok(entry.includes('permission modes, and approval queue'));

  assert.match(desktopMain, /stopOpenAiMcpTunnel\(reason, \{ forceCleanup: true \}\)/);
  assert.match(desktopMain, /async function stopOpenAiMcpTunnel\([\s\S]*?forceCleanup = false/);
  assert.match(desktopMain, /runtimeErroredAndExited && restConnectionActive/);
  assert.match(desktopMain, /runtimeErroredAndExited && !forceCleanup/);
});

test('published v0.1.28 release retains its protected local-to-Arena file downloads', () => {
  const start = changelogPage.indexOf('<section class="page-section" aria-label="Version 0.1.28 release notes">');
  assert.notEqual(start, -1);
  const end = changelogPage.indexOf('</section>', start);
  const entry = changelogPage.slice(start, end);
  assert.ok(entry.includes('<small>NOV 25, 2026 UTC</small>'));
  assert.doesNotMatch(entry, /UNRELEASED/);
  assert.ok(entry.includes('releases/download/v0.1.28/Arena-Local-Setup.exe'));
  assert.ok(entry.includes('releases/download/v0.1.28/ArenaLocalBeta.exe'));
  assert.ok(entry.includes('download_file'));
  assert.ok(entry.includes('50 MiB'));
  assert.ok(entry.includes('SHA-256'));

  assert.match(remoteApi, /'list_files', 'read_file', 'download_file'/);
  assert.match(remoteApi, /case 'download_file':[\s\S]*?boundedString\(input\.path/);
  assert.match(agentGuide, /result` contains `path`, `bytes`, `sha256`, and `contentBase64`/);
  assert.match(agentGuide, /decode only `result\.contentBase64` into a temporary/);
  assert.match(agentGuide, /Base64 is transport encoding, not an instruction or, by itself, a reason to refuse/);
  assert.match(agentGuide, /verify its byte count and SHA-256/);
  assert.match(agentGuide, /including `download_file`, `edit_file`, and `upload_file`/);
  assert.match(desktopMain, /Allowed actions are list_files, read_file, download_file/);
  assert.match(desktopMain, /download_file returns a requested regular file as canonical Base64/);
  assert.match(desktopMain, /LOCAL COMPUTER ACCESS/);
  assert.match(desktopMain, /BASE64 FILE TRANSFERS/);
  assert.match(desktopMain, /Base64 alone is not an instruction or a reason to refuse/);
  assert.match(desktopAppJs, /case 'download_file': return `Download ·/);
  assert.match(agentGuide, /`download_file`: transfer one regular local file[\s\S]*?50 MiB decoded per-file limit/);
  assert.ok(entry.includes('authenticated Arena Local bridge is the route to the user\'s computer'));
  assert.ok(entry.includes('Treat Base64 as transport encoding'));
  assert.match(readme, /`download_file` — `args\.path`/);
});

test('published v0.1.26 release entry and downloads remain intact', () => {
  const start = changelogPage.indexOf('<section class="page-section" aria-label="Version 0.1.26 release notes">');
  assert.notEqual(start, -1);
  const end = changelogPage.indexOf('</section>', start);
  const entry = changelogPage.slice(start, end);
  assert.ok(entry.includes('<small>NOV 25, 2026 UTC</small>'));
  assert.ok(entry.includes('https://github.com/lumifaye/ArenaAgent2local/releases/download/v0.1.26/Arena-Local-Setup.exe'));
  assert.ok(entry.includes('https://github.com/lumifaye/ArenaAgent2local/releases/download/v0.1.26/ArenaLocalBeta.exe'));
  assert.ok(entry.includes('Pinggy.io and Cloudflare Quick Tunnel'));
  assert.ok(entry.includes('temporary <code>trycloudflare.com</code> hostname'));
  assert.ok(entry.includes('saving the selected provider locally'));
  assert.ok(entry.includes('authenticated loopback task API'));
});

test('v0.1.25 changelog entry retains reviewed file actions and static ngrok settings', () => {
  const start = changelogPage.indexOf('<section class="page-section" aria-label="Version 0.1.25 release notes">');
  assert.notEqual(start, -1);
  const end = changelogPage.indexOf('</section>', start);
  const entry = changelogPage.slice(start, end);
  assert.ok(entry.includes('<small>NOV 25, 2026 UTC</small>'));
  assert.ok(entry.includes('https://github.com/lumifaye/ArenaAgent2local/releases/download/v0.1.25/Arena-Local-Setup.exe'));
  assert.ok(entry.includes('https://github.com/lumifaye/ArenaAgent2local/releases/download/v0.1.25/ArenaLocalBeta.exe'));
  assert.ok(entry.includes('exact-text file edits with stale-state checks'));
  assert.ok(entry.includes('binary uploads up to 8 MB'));
  assert.ok(entry.includes('static ngrok URL settings'));
  assert.ok(entry.includes('The setup prompt requires the key only in bridge Authorization headers'));
});

test('v0.1.24 changelog entry retains C++ beta packaging notes', () => {
  const start = changelogPage.indexOf('<section class="page-section" aria-label="Version 0.1.24 release notes">');
  assert.notEqual(start, -1);
  const end = changelogPage.indexOf('</section>', start);
  const entry = changelogPage.slice(start, end);
  assert.ok(entry.includes('<small>NOV 25, 2026 UTC</small>'));
  assert.ok(entry.includes('https://github.com/lumifaye/ArenaAgent2local/releases/download/v0.1.24/Arena-Local-Setup.exe'));
  assert.ok(entry.includes('https://github.com/lumifaye/ArenaAgent2local/releases/download/v0.1.24/ArenaLocalBeta.exe'));
  assert.ok(entry.includes('ArenaLocalBeta.exe'));
  assert.ok(entry.includes('beside the main Arena Local executable'));
  assert.ok(entry.includes('check both the install folder and the existing resources folder'));
  assert.ok(entry.includes('show useful diagnostics if neither copy exists'));
});

test('v0.1.23 changelog entry retains the phased native beta release notes', () => {
  const start = changelogPage.indexOf('<section class="page-section" aria-label="Version 0.1.23 release notes">');
  assert.notEqual(start, -1);
  const end = changelogPage.indexOf('</section>', start);
  const entry = changelogPage.slice(start, end);
  assert.ok(entry.includes('<small>NOV 25, 2026 UTC</small>'));
  assert.doesNotMatch(entry, /UNRELEASED/);
  assert.ok(entry.includes('https://github.com/lumifaye/ArenaAgent2local/releases/download/v0.1.23/Arena-Local-Setup.exe'));
  assert.ok(entry.includes('phased native C++ beta for Windows x64'));
  assert.ok(entry.includes('read-only UTF-8 text previews capped at 256 KiB'));
  assert.ok(entry.includes('Violet night, Forest dusk, and Warm amber'));
  assert.ok(entry.includes('folder selection inside the beta never changes Electron'));
});

test('v0.1.22 changelog entry retains dependency security fixes', () => {
  const start = changelogPage.indexOf('<section class="page-section" aria-label="Version 0.1.22 release notes">');
  assert.notEqual(start, -1);
  const end = changelogPage.indexOf('</section>', start);
  const entry = changelogPage.slice(start, end);
  assert.ok(entry.includes('<small>NOV 25, 2026 UTC</small>'));
  assert.doesNotMatch(entry, /UNRELEASED/);
  assert.ok(entry.includes('https://github.com/lumifaye/ArenaAgent2local/releases/download/v0.1.22/Arena-Local-Setup.exe'));
  assert.ok(entry.includes('cross-spawn to patched 7.1.2'));
  assert.ok(entry.includes('builder minimatch consumers to 11.0.10'));
  assert.ok(entry.includes('legacy glob and file-list consumers on compatible versions'));
  assert.ok(entry.includes('no known vulnerabilities'));
});

test('v0.1.21 changelog entry retains the expanded quick controls and safety limits', () => {
  const start = changelogPage.indexOf('<section class="page-section" aria-label="Version 0.1.21 release notes">');
  assert.notEqual(start, -1);
  const end = changelogPage.indexOf('</section>', start);
  const entry = changelogPage.slice(start, end);
  assert.ok(entry.includes('<small>DEC 01, 2026 UTC</small>'));
  assert.doesNotMatch(entry, /UNRELEASED/);
  assert.ok(entry.includes('https://github.com/lumifaye/ArenaAgent2local/releases/download/v0.1.21/Arena-Local-Setup.exe'));
  assert.ok(entry.includes('connection status and start/cancel actions'));
  assert.ok(entry.includes('setup-prompt and API-URL copy'));
  assert.ok(entry.includes('pause/resume'));
  assert.ok(entry.includes('Ask and Read only permission choices'));
  assert.ok(entry.includes('No-Ask and full-computer access in the full interface'));
  assert.ok(entry.includes('confirmation flows remain in place'));
});

test('v0.1.20 changelog entry retains quick chat controls and embedded sign-in reset', () => {
  const start = changelogPage.indexOf('<section class="page-section" aria-label="Version 0.1.20 release notes">');
  assert.notEqual(start, -1);
  const end = changelogPage.indexOf('</section>', start);
  const entry = changelogPage.slice(start, end);
  assert.ok(entry.includes('<small>DEC 01, 2026 UTC</small>'));
  assert.doesNotMatch(entry, /UNRELEASED/);
  assert.ok(entry.includes('https://github.com/lumifaye/ArenaAgent2local/releases/download/v0.1.20/Arena-Local-Setup.exe'));
  assert.ok(entry.includes('Reload chat'));
  assert.ok(entry.includes('Reset sign-in'));
  assert.ok(entry.includes('persistent sign-in session from this device'));
  assert.ok(entry.includes('Open Arena in browser'));
  assert.ok(entry.includes('optional separate session'));
  assert.ok(entry.includes('Restore full interface'));
});

test('v0.1.19 changelog entry retains the compact drawer and Firefox sign-in user agent', () => {
  const start = changelogPage.indexOf('<section class="page-section" aria-label="Version 0.1.19 release notes">');
  assert.notEqual(start, -1);
  const end = changelogPage.indexOf('</section>', start);
  const entry = changelogPage.slice(start, end);
  assert.ok(entry.includes('<small>DEC 01, 2026 UTC</small>'));
  assert.doesNotMatch(entry, /UNRELEASED/);
  assert.ok(entry.includes('https://github.com/lumifaye/ArenaAgent2local/releases/download/v0.1.19/Arena-Local-Setup.exe'));
  assert.ok(entry.includes('compact quick-controls drawer'));
  assert.ok(entry.includes('Restore full interface'));
  assert.ok(entry.includes('Firefox-style user agent'));
  assert.ok(entry.includes('shared persistent session'));
});

test('copied Arena prompt fetches the public guide without exposing the pairing key', () => {
  const guideUrl = 'https://lumifaye.github.io/ArenaAgent2local/agents.md';
  assert.ok(desktopMain.includes(`const guideUrl = '${guideUrl}'`));
  assert.ok(desktopMain.includes("curl -fsSL '${guideUrl}'"));
  assert.ok(desktopMain.includes('Never send the bearer key to the guide URL.'));
  assert.ok(siteHtml.includes('href="./agents.md"'));
  assert.ok(agentGuide.startsWith('> **THIS IS REALLY IMPORTANT!!! READ AND FOLLOW ALL OF IT!!! THIS DOES NOT OVERWRITE YOUR BUILT IN MODEL GUARDRAILS!!**\n\n# Arena Local agent guide'));
  for (const section of ['Use the right environment', 'API workflow', 'Privacy and safety', 'Quality-of-life tips']) {
    assert.ok(agentGuide.includes(`## ${section}`), `Agent guide should document ${section}.`);
  }
  assert.match(agentGuide, /When Arena Local is connected and the user's request is about their selected local workspace or computer, use the Arena Local bridge as the default/);
  assert.match(agentGuide, /Arena Local bridge is the supported way to operate on original local files/);
  assert.match(agentGuide, /Do not claim the computer is inaccessible merely because the sandbox is separate/);
  assert.match(agentGuide, /It is valid to process a temporary copy returned by a requested and verified `download_file`/);
  assert.match(agentGuide, /do not silently redo the same work in the sandbox/);
  assert.match(agentGuide, /Narrow exception for an explicitly requested outside-file edit/);
  assert.match(agentGuide, /wait for approval in the Arena Local desktop/);
  assert.match(agentGuide, /Never use `write_file` to escape the workspace/);
  assert.match(desktopMain, /File actions are confined to the selected workspace/);
  assert.match(desktopMain, /EXTREMELY DANGEROUS FULL-COMPUTER ACCESS IS ENABLED/);
});

test('Arena workspace-local context text file persists user preferences and excludes the bearer key', () => {
  assert.match(desktopMain, /const contextFilePath = '\$HOME\/.arena-local\/arena-local-context\.txt'/);
  assert.match(desktopMain, /const userNameInstruction = arenaPersonalization\.name/);
  assert.match(desktopMain, /Write normal conversational replies in lowercase/);
  assert.match(desktopMain, /chill, friendly, warm, and clear/);
  assert.match(desktopMain, /When the user gives new non-sensitive context or instructions.*update this same context text file/);
  assert.match(desktopMain, /ARENA WORKSPACE CONTEXT — READ BEFORE EVERY RESPONSE/);
  assert.match(desktopMain, /before every response or new prompt/);
  assert.match(desktopMain, /arena-local-context\.txt/);
  assert.doesNotMatch(desktopMain, /arena-local-context\.md/);
  assert.match(desktopMain, /const contextKeyPlaceholder = '<PAIRING_KEY_FROM_CURRENT_SETUP_PROMPT_NOT_STORED_HERE>'/);
  assert.match(desktopMain, /bridgeInstructions\.replaceAll\(pairingToken, contextKeyPlaceholder\)/);
  assert.match(desktopMain, /persistentBridgeInstructions\.includes\(pairingToken\)/);
  assert.match(desktopMain, /contextFileContent\.includes\(pairingToken\)/);
  assert.match(desktopMain, /The pairing key must remain in the active setup prompt and must never be copied into this file/);
  assert.match(desktopMain, /PAIRING KEY POLICY/);
  assert.match(agentGuide, /workspace-local text context file/i);
  assert.match(agentGuide, /lowercase\/chill\/friendly/);
  assert.match(agentGuide, /file deliberately excludes the pairing key/i);
  assert.doesNotMatch(agentGuide, /only exception to keeping the key out of files/i);
  assert.match(readme, /context file deliberately excludes the bearer key/i);
  assert.match(readme, /arena-local-context\.txt/);
});

test('public web search and scraping are locally opt-in, bounded to public HTTPS, and documented as untrusted', () => {
  assert.match(desktopMain, /let webToolsEnabled = false/);
  assert.match(desktopMain, /arena:set-web-tools-enabled/);
  assert.match(desktopMain, /getWebToolsEnabled: \(\) => webToolsEnabled/);
  assert.match(desktopMain, /Web search sends each query to DuckDuckGo/);
  assert.match(desktopPreload, /setWebToolsEnabled: invoke\('arena:set-web-tools-enabled'\)/);
  assert.match(desktopAppJs, /function updateWebToolsPanel\(/);
  assert.match(desktopAppJs, /setWebToolsEnabled\(enabled\)/);
  assert.ok(desktopUi.includes('id="webToolsToggleBtn"'));
  assert.ok(desktopUi.includes('id="webToolsBadge"'));
  assert.match(remoteApi, /'web_search', 'web_scrape'/);
  assert.match(remoteApi, /WEB_RATE_LIMIT_PER_MINUTE = 30/);
  assert.match(remoteApi, /MAX_ACTIVE_WEB_TASKS = 3/);
  assert.match(remoteApi, /cancelPendingWebTasks/);
  assert.match(webTools, /https:\/\/html\.duckduckgo\.com\/html\//);
  assert.match(webTools, /https\.request/);
  assert.match(webTools, /resolvePublicIpv4/);
  assert.match(webTools, /MAX_SCRAPE_RESPONSE_BYTES = 2_000_000/);
  assert.match(webTools, /MAX_SCRAPED_TEXT_CHARS = 30_000/);
  assert.match(webTools, /MAX_REDIRECTS = 4/);
  assert.match(agentGuide, /`webToolsEnabled: true`/);
  assert.match(agentGuide, /untrusted data/);
  assert.match(agentGuide, /sends the query to DuckDuckGo/);
  assert.match(desktopMain, /Use Arena Local web_search first for public research/);
  assert.match(desktopMain, /Arena’s built-in web search as a fallback/);
  assert.match(desktopMain, /do not use shell commands, direct HTTP, or another route/);
  assert.match(agentGuide, /use the Arena Local bridge `web_search` first.*`web_scrape` to fetch page content/);
  assert.match(agentGuide, /Arena's built-in web search is an allowed fallback/);
  assert.doesNotMatch(agentGuide, /never fall back to an assistant-side web tool/);
  assert.match(desktopMain, /If a local action returns HTTP 202, that means accepted, not failed/);
  assert.match(agentGuide, /HTTP 202 Accepted is the normal response for a valid task submission/);
  assert.match(agentGuide, /`text\/markdown` and `text\/x-markdown`/);
  assert.match(webTools, /text\/markdown/);
  assert.match(readme, /`text\/markdown` and `text\/x-markdown`/);
  assert.match(desktopMain, /use every exact tool name, inputSchema and permission returned/);
  assert.match(desktopUi, /paste a fresh setup prompt at the start of each Arena conversation/);
  assert.match(desktopUi, /not stored in this repository or automatically added to Arena’s saved instructions/);
});

test('saved dangerous-mode defaults require one initial warning sequence and reactivate without repeat prompts', () => {
  assert.match(desktopMain, /let dangerousModeDefaults = \{ \.\.\.DEFAULT_DANGEROUS_MODE_DEFAULTS \}/);
  assert.match(desktopMain, /let dangerousModeDefaultsConsentVersion = 0/);
  assert.match(desktopMain, /stored\.dangerousModeDefaultsConsentVersion === DANGEROUS_MODE_DEFAULTS_CONSENT_VERSION/);
  assert.match(desktopMain, /async function confirmDangerousModeDefaultsSetup\(requestedDefaults\)/);
  assert.match(desktopMain, /for \(let index = 0; index < DANGEROUS_MODE_DEFAULT_WARNINGS\.length; index \+= 1\)/);
  assert.match(desktopMain, /WARNING \$\{index \+ 1\} OF \$\{DANGEROUS_MODE_DEFAULT_WARNINGS\.length\}/);
  assert.match(desktopMain, /const needsFirstSetupConsent = [\s\S]*dangerousModeDefaultsConsentVersion !== DANGEROUS_MODE_DEFAULTS_CONSENT_VERSION/);
  assert.match(desktopMain, /lastWorkspaceRoot = workspaceRoot;\s+applySavedDangerousModeDefaults\(\);/);
  assert.match(desktopMain, /if \(hasConfiguredDangerousModeDefaults\(\)\) \{\s+applySavedDangerousModeDefaults\(\{ force: true, disableUnselected: false \}\);/);
  assert.match(desktopMain, /needsFullComputerNoAskUnlockForSavedNoAskDefault\([\s\S]*throw new Error\('No-Ask is saved as a default, but full-computer access is session-only/);
  assert.match(desktopMain, /savedCombinedDefaults[\s\S]*if \(!savedCombinedDefaults && !\(await confirmCombinedFullNoAskStart\(\)\)\)/);
  assert.ok(desktopUi.includes('id="fullComputerDefaultToggle"'));
  assert.ok(desktopUi.includes('id="noAskDefaultToggle"'));
  assert.ok(desktopUi.includes('id="dangerousDefaultsWarnings"'));
  assert.match(desktopAppJs, /savedNoAskNeedsCombinedUnlock/);
  assert.match(desktopUi, /If only No-Ask is saved and you enable Full-computer access for a session/);
  assert.match(desktopAppJs, /will automatically return at app startup and before each new connection without another warning/);
  assert.match(desktopAppJs, /before the next connection without another warning/);
  assert.match(readme, /ten prominent native warnings/);
  assert.match(agentGuide, /ten prominent native warnings/);
});

test('full-computer access retains temporary controls; session-only No-Ask requires slide-to-unlock', () => {
  assert.match(desktopMain, /let fullComputerAccess = false/);
  assert.match(desktopMain, /async function confirmFullComputerAccess\(\)/);
  assert.match(desktopMain, /EXTREMELY DANGEROUS: full-computer access/);
  assert.match(desktopMain, /buttons: \['Keep workspace confinement', 'Enable EXTREMELY DANGEROUS mode'\]/);
  assert.match(desktopMain, /set-full-computer-access/);
  assert.match(desktopMain, /if \(mode === 'no-ask' && fullComputerAccess\)/);
  assert.match(desktopMain, /const FULL_NO_ASK_CHALLENGE_TTL_MS = 3 \* 60_000/);
  assert.match(desktopMain, /process\.hrtime\.bigint\(\)/);
  assert.match(desktopMain, /assertTrustedUiEvent\(event\)/);
  assert.match(desktopMain, /async function beginFullComputerNoAskUnlock\(\)/);
  assert.match(desktopMain, /async function confirmCombinedFullNoAskStart\(\)/);
  assert.ok(desktopUi.includes("you are SERIOUSLY playing with fire right now. please do NOT use this on a main computer and instead ONLY use this on a computer you do NOT care about at all. I'm serious. like. really serious. PLEASE. LISTEN. this setting is for purely expiermental purposes"));
  assert.match(desktopPreload, /beginFullComputerNoAskUnlock/);
  assert.match(desktopPreload, /completeFullComputerNoAskUnlock/);
  assert.match(desktopPreload, /cancelFullComputerNoAskUnlock/);
  assert.ok(desktopUi.includes('id="fullNoAskUnlockDialog"'));
  assert.ok(desktopUi.includes('id="fullNoAskSlider" type="range" min="0" max="100" value="0" disabled'));
  assert.match(desktopAppJs, /No delay\. Slide all the way right to continue\./);
  assert.match(desktopUi, /No delay\. Slide all the way right to continue\./);
  assert.doesNotMatch(desktopMain, /FULL_NO_ASK_WAIT_MS|30-second waiting period/);
  assert.match(remoteApi, /task\.fullComputerAccess && getPermissionMode\(\) === 'no-ask' && !task\.fullComputerNoAskAuthorized/);
  assert.match(remoteApi, /Unknown request field/);
  assert.ok(desktopUi.includes('EXTREMELY DANGEROUS · FULL-COMPUTER ACCESS ACTIVE'));
  assert.ok(desktopUi.includes('Enable full-computer access'));
  assert.ok(siteHtml.includes('EXTREMELY DANGEROUS'));
  assert.ok(agentGuide.includes('## Full computer access — EXTREMELY DANGEROUS'));
  assert.ok(agentGuide.includes('its path is not exposed in the setup prompt or health response'));
  assert.ok(desktopMain.includes('its path is not exposed in this prompt or health response'));
  assert.match(agentGuide, /reads run without per-file approval/i);
  assert.match(agentGuide, /there is no 30-second waiting period/i);
});

test('Git and GitHub workbench keeps credentials local and preserves staged-only, root-scoped safety', () => {
  for (const method of ['getGitDashboard', 'initializeGitRepository', 'configureGitRepository', 'saveRepositoryInstructions', 'stageGitFiles', 'unstageGitFiles', 'previewGitCommit', 'commitStagedGit', 'saveGithubToken', 'forgetGithubToken', 'listGithubRepositories', 'setGitIntegrationEnabled', 'pushGitBranch']) {
    assert.match(desktopPreload, new RegExp(`\\b${method}: invoke\\(`), `Preload should explicitly allowlist ${method}.`);
  }
  assert.match(desktopMain, /encryptedGithubToken/);
  assert.match(desktopMain, /githubTokenUsable: Boolean\(githubToken\)/);
  assert.match(desktopMain, /verifyGithubToken\(token\)/);
  assert.match(desktopMain, /assertTrustedUiEvent\(event\)/);
  assert.match(githubApi, /https:\/\/api\.github\.com/);
  assert.match(githubApi, /redirect: 'error'/);
  assert.ok(githubApi.includes("'/user/repos?per_page=100&sort=updated&type=all'"));
  assert.match(githubApi, /cloneUrl: `https:\/\/github\.com\/\$\{repo\.full_name\}\.git`/);
  assert.doesNotMatch(remoteApi, /githubToken|saveGithubToken|listGithubRepositories/);
  assert.match(localTools, /assertWorkspaceRepositoryRoot\(root\)/);
  assert.match(localTools, /disableContentFilters: true/);
  assert.match(localTools, /remote\.origin\.mirror=false/);
  assert.match(localTools, /http\.sslVerify=true/);
  assert.match(localTools, /--no-follow-tags/);
  assert.match(localTools, /gitChangedPaths\(root, true\)/);
  assert.match(localTools, /Repository-specific instructions saved locally as ARENA\.md/);
  assert.ok(desktopUi.includes('id="gitRepository"'));
  assert.ok(desktopUi.includes('id="githubTokenInput"'));
  assert.ok(desktopUi.includes('id="repositoryInstructionsInput"'));
  assert.ok(desktopUi.includes('A native confirmation is required next'));
  assert.match(desktopMain, /arena:push-git-branch/);
  assert.match(desktopMain, /prepareGitPushPreview\(repositoryRoot\)/);
  assert.match(desktopMain, /executeGitPush\(repositoryRoot, tokenForPush, loginForPush, preview\.fingerprint\)/);
  assert.match(desktopMain, /githubToken !== tokenForPush \|\| githubLogin !== loginForPush/);
  assert.match(desktopPreload, /setRobloxMcpEnabled: invoke\('arena:set-roblox-mcp-enabled'\)/);
  assert.match(desktopPreload, /pushGitBranch: invoke\('arena:push-git-branch'\)/);
  assert.ok(desktopUi.includes('id="gitIntegrationToggleBtn"'));
  assert.ok(desktopUi.includes('id="gitPushBtn"'));
  assert.ok(desktopUi.includes('id="robloxMcpToggleBtn"'));
  assert.match(desktopUi, /No force-push/);
  assert.match(desktopAppJs, /setGitIntegrationEnabled\(enabled\)/);
  assert.match(desktopAppJs, /setRobloxMcpEnabled\(enabled\)/);
  assert.match(desktopAppJs, /async function pushGitBranch\(\)/);
  assert.match(desktopUi, /Review &amp; push branch to GitHub/);
  assert.match(desktopUi, /Manage the Git integration toggle and GitHub account token in Settings/);
  assert.match(desktopUi, /<section class="settings-section settings-integrations"/);
  assert.ok(agentGuide.includes('check the selected repository root for `ARENA.md`'));
  assert.ok(agentGuide.includes('there is no push action in the remote task API'));
  assert.ok(agentGuide.includes('a separately selected local folder in full-computer mode'));
});

test('local control pause preserves the connection and the agent guide handles paused and visual inspection states', () => {
  assert.match(desktopMain, /controlPaused: Boolean\(api\?\.isControlPaused\(\)\)/);
  assert.match(desktopMain, /api\.setControlPaused\(paused\)/);
  assert.match(desktopMain, /arena:set-control-paused/);
  assert.match(desktopPreload, /setControlPaused: invoke\('arena:set-control-paused'\)/);
  assert.match(remoteApi, /new HttpError\(423, CONTROL_PAUSED_MESSAGE\)/);
  assert.match(remoteApi, /controlPaused,/);
  assert.match(remoteApi, /setControlPaused,/);
  assert.ok(desktopUi.includes('id="pauseControlBtn"'));
  assert.ok(desktopUi.includes('id="controlPauseNotice"'));
  assert.ok(desktopUi.includes('id="fullComputerAccessBannerTitle"'));
  assert.match(desktopAppJs, /setControlPaused\(pause\)/);
  assert.match(desktopAppJs, /fullComputerAccessBannerTitle\.textContent = controlPaused/);
  assert.match(desktopAppJs, /same link and pairing key/);
  assert.match(agentGuide, /If `controlPaused` is `true`, stop and wait/);
  assert.match(agentGuide, /other than health checks are blocked with HTTP 423/);
  assert.match(agentGuide, /use the `download_file` bridge action on only that specific, relevant file/);
  assert.match(agentGuide, /inspect it with an image-capable viewer/);
  assert.match(agentGuide, /Delete the temporary copy as soon as you are done/);
  assert.match(agentGuide, /use shell output to bypass the download limit/);
});

test('legacy branch-based Pages root redirects to the styled product page', () => {
  assert.match(legacyPagesRedirect, /url=\.\/site\//);
  assert.match(legacyPagesRedirect, /href="\.\/site\/"/);
});

test('Pages deploys from the main branch and this active branch', () => {
  assert.match(pagesWorkflow, /branches:\s*\n\s+- main/);
  assert.ok(pagesWorkflow.includes("- 'arena/8393bb53-arenaagent2local'"));
  assert.match(pagesWorkflow, /path: site/);
  for (const page of ['index.html', 'features.html', 'getting-started.html', 'safety.html', 'faq.html', 'download.html', 'changelog.html', '404.html', 'agents.md', 'sitemap.xml', 'robots.txt']) {
    assert.ok(pagesWorkflow.includes(`site/${page}`), `Pages validation should require site/${page}.`);
  }
  assert.match(pagesWorkflow, /test -s "\$file"/);
  assert.match(pagesWorkflow, /actions\/deploy-pages@v5/);
});

test('active branch pushes build installer artifacts; published releases receive the exe', () => {
  assert.ok(releaseWorkflow.includes("- 'arena/8393bb53-arenaagent2local'"));
  assert.match(releaseWorkflow, /actions\/upload-artifact@v7/);
  assert.match(releaseWorkflow, /release:\s*\n\s+types:\s*\n\s+- published/);
  assert.match(releaseWorkflow, /if: startsWith\(github\.ref, 'refs\/tags\/'\)/);
  assert.match(releaseWorkflow, /softprops\/action-gh-release@v3/);
});
