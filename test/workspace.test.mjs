import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import {
  MAX_UPLOAD_FILE_BYTES,
  copyWorkspaceFile,
  createWorkspaceFolder,
  downloadWorkspaceFile,
  listWorkspace,
  moveWorkspaceFile,
  prepareWorkspaceEdit,
  previewWorkspaceFileOperation,
  previewWorkspaceFolder,
  previewWorkspaceUpload,
  previewWorkspaceWrite,
  readForAgent,
  READ_TOOLS,
  renameWorkspaceFile,
  runWorkspaceCommand,
  resolveWorkspaceRoot,
  resolveWorkspacePath,
  searchWorkspace,
  writeWorkspaceFile,
  writeWorkspaceUpload,
} from '../src/workspace.mjs';

async function makeWorkspace(t) {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'arena-local-test-'));
  const rootPath = path.join(parent, 'workspace');
  await fs.mkdir(rootPath);
  const root = await resolveWorkspaceRoot(rootPath);
  t.after(() => fs.rm(parent, { recursive: true, force: true }));
  return { parent, root };
}

test('workspace listing and reading stay within the selected root', async (t) => {
  const { root } = await makeWorkspace(t);
  await fs.mkdir(path.join(root, 'src'));
  await fs.writeFile(path.join(root, 'src', 'app.js'), 'export const answer = 42;\n');
  await fs.writeFile(path.join(root, '.env'), 'SECRET=not-for-the-agent');
  await fs.mkdir(path.join(root, '.git'));
  await fs.writeFile(path.join(root, '.git', 'config'), 'private');

  const listing = await listWorkspace(root, '.');
  assert.deepEqual(listing.entries.map((entry) => entry.name).sort(), ['.env', 'src']);
  assert.equal(listing.entries.find((entry) => entry.name === '.env').protected, true);
  assert.equal((await readForAgent(root, 'src/app.js')).content, 'export const answer = 42;\n');
  await assert.rejects(readForAgent(root, '.env'), /protected/i);
  await assert.rejects(readForAgent(root, '.git/config'), /protected directory/i);
});

test('download_file returns binary bytes with a checksum, respects file protections, and enforces 50 MiB', async (t) => {
  assert.equal(READ_TOOLS.has('download_file'), true, 'downloads are classified as read-only tools');
  const { root } = await makeWorkspace(t);
  const binary = Buffer.from([0, 255, 1, 128, 65, 66, 0]);
  await fs.writeFile(path.join(root, 'artifact.bin'), binary);

  const downloaded = await downloadWorkspaceFile(root, 'artifact.bin');
  assert.equal(downloaded.path, 'artifact.bin');
  assert.equal(downloaded.bytes, binary.byteLength);
  assert.equal(downloaded.sha256, crypto.createHash('sha256').update(binary).digest('hex'));
  assert.deepEqual(Buffer.from(downloaded.contentBase64, 'base64'), binary);
  assert.equal(Buffer.from(downloaded.contentBase64, 'base64').toString('base64'), downloaded.contentBase64);
  assert.deepEqual(await fs.readFile(path.join(root, 'artifact.bin')), binary);

  await fs.writeFile(path.join(root, '.env'), 'SECRET=do-not-transfer');
  await assert.rejects(downloadWorkspaceFile(root, '.env'), /protected/i);

  const exactLimitPath = path.join(root, 'max-size.bin');
  await fs.writeFile(exactLimitPath, '');
  await fs.truncate(exactLimitPath, MAX_UPLOAD_FILE_BYTES);
  let exactLimitDownload = await downloadWorkspaceFile(root, 'max-size.bin');
  assert.equal(exactLimitDownload.bytes, MAX_UPLOAD_FILE_BYTES);
  assert.equal(exactLimitDownload.contentBase64.length, Math.ceil(MAX_UPLOAD_FILE_BYTES / 3) * 4);
  assert.match(exactLimitDownload.contentBase64, /^A+=$/, 'a sparse zero-filled file should retain exact canonical Base64 bytes');
  exactLimitDownload = null;

  const oversizedPath = path.join(root, 'too-large.bin');
  await fs.writeFile(oversizedPath, '');
  await fs.truncate(oversizedPath, MAX_UPLOAD_FILE_BYTES + 1);
  await assert.rejects(downloadWorkspaceFile(root, 'too-large.bin'), /50 MB per file/i);
});

test('atomic ARENA.md save leftovers remain protected from file reads and search', async (t) => {
  const { root } = await makeWorkspace(t);
  const temporaryName = '.arena-local-instructions-01234567-89ab-cdef-0123-456789abcdef.tmp';
  await fs.writeFile(path.join(root, temporaryName), 'private repository-instructions draft');
  const listing = await listWorkspace(root, '.');
  assert.equal(listing.entries.find((entry) => entry.name === temporaryName).protected, true);
  await assert.rejects(readForAgent(root, temporaryName), /protected/i);
  const results = await searchWorkspace(root, 'private repository-instructions');
  assert.deepEqual(results.matches, []);
});

test('parent traversal, absolute paths, and symbolic links are rejected', async (t) => {
  const { parent, root } = await makeWorkspace(t);
  await fs.writeFile(path.join(parent, 'outside.txt'), 'outside');
  await assert.rejects(resolveWorkspacePath(root, '../outside.txt'), /Parent-directory|outside/i);
  await assert.rejects(resolveWorkspacePath(root, path.join(parent, 'outside.txt')), /Absolute paths/i);

  const linkPath = path.join(root, 'escape');
  try {
    await fs.symlink(path.join(parent, 'outside.txt'), linkPath);
  } catch (error) {
    if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) return t.skip('Symlinks are unavailable in this environment.');
    throw error;
  }
  await assert.rejects(readForAgent(root, 'escape'), /Symbolic links/i);
  await assert.rejects(downloadWorkspaceFile(root, 'escape'), /Symbolic links/i);
  await assert.rejects(writeWorkspaceFile(root, 'escape', 'overwrite'), /Symbolic links/i);
  await fs.mkdir(path.join(parent, 'outside-dir'));
  await fs.writeFile(path.join(parent, 'outside-dir', 'nested.txt'), 'outside through a directory link');
  await fs.symlink(path.join(parent, 'outside-dir'), path.join(root, 'linked-folder'));
  await assert.rejects(readForAgent(root, 'linked-folder/nested.txt'), /Symbolic links/i);
});

test('writes are workspace-relative and search skips protected directories', async (t) => {
  const { root } = await makeWorkspace(t);
  await fs.mkdir(path.join(root, 'src'));
  await fs.writeFile(path.join(root, 'src', 'app.js'), 'find-me here\n');
  await fs.mkdir(path.join(root, 'node_modules'));
  await fs.writeFile(path.join(root, 'node_modules', 'secret.txt'), 'find-me hidden\n');

  const result = await writeWorkspaceFile(root, 'src/new.txt', 'hello\n');
  assert.equal(result.written, true);
  assert.equal(await fs.readFile(path.join(root, 'src', 'new.txt'), 'utf8'), 'hello\n');
  const matches = await searchWorkspace(root, 'find-me');
  assert.deepEqual(matches.matches.map((item) => item.path), ['src/app.js']);
  await assert.rejects(writeWorkspaceFile(root, '../outside.txt', 'nope'), /Parent-directory|outside/i);
});

test('exact-text edits require unique matches, produce a complete preview, and refuse stale approval state', async (t) => {
  const { root } = await makeWorkspace(t);
  const filePath = path.join(root, 'app.js');
  const before = 'const label = "old";\nconst enabled = false;\n';
  await fs.writeFile(filePath, before);
  const prepared = await prepareWorkspaceEdit(root, 'app.js', [
    { find: 'const label = "old";', replace: 'const label = "new";' },
    { find: 'const enabled = false;', replace: 'const enabled = true;' },
  ]);
  assert.equal(prepared.preview.before, before);
  assert.equal(prepared.preview.after, 'const label = "new";\nconst enabled = true;\n');
  assert.deepEqual(prepared.expectedWriteState, { exists: true, before });
  await assert.rejects(prepareWorkspaceEdit(root, 'app.js', [{ find: 'missing', replace: 'replacement' }]), /could not find/i);
  await fs.writeFile(filePath, 'repeat repeat\n');
  await assert.rejects(prepareWorkspaceEdit(root, 'app.js', [{ find: 'repeat', replace: 'once' }]), /matched more than once/i);
  const replaceAll = await prepareWorkspaceEdit(root, 'app.js', [{ find: 'repeat', replace: 'once', replaceAll: true }]);
  assert.equal(replaceAll.content, 'once once\n');
  await fs.writeFile(filePath, 'changed after preview\n');
  await assert.rejects(writeWorkspaceFile(root, 'app.js', prepared.content, prepared.expectedWriteState), /changed after you reviewed it/i);
});

test('binary uploads are byte-preserving, size-bounded, and bind approval to the old file hash', async (t) => {
  const { root } = await makeWorkspace(t);
  const binary = Buffer.from([0, 255, 1, 128, 65, 66, 0]);
  const preview = await previewWorkspaceUpload(root, 'artifact.bin', binary);
  assert.equal(preview.path, 'artifact.bin');
  assert.equal(preview.exists, false);
  assert.equal(preview.afterBytes, binary.byteLength);
  assert.match(preview.afterSha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(preview.expectedWriteState, { exists: false, bytes: 0, sha256: null });
  const result = await writeWorkspaceUpload(root, 'artifact.bin', binary, preview.expectedWriteState);
  assert.equal(result.written, true);
  assert.equal(result.bytes, binary.byteLength);
  assert.equal(result.sha256, preview.afterSha256);
  assert.deepEqual(await fs.readFile(path.join(root, 'artifact.bin')), binary);

  const overwritePreview = await previewWorkspaceUpload(root, 'artifact.bin', Buffer.from('new bytes'));
  await fs.writeFile(path.join(root, 'artifact.bin'), Buffer.from('external change'));
  await assert.rejects(
    writeWorkspaceUpload(root, 'artifact.bin', Buffer.from('new bytes'), overwritePreview.expectedWriteState),
    /changed after you reviewed the upload/i,
  );
  await assert.rejects(previewWorkspaceUpload(root, '.env', binary), /protected/i);
});

test('per-file uploads are capped at 50 MiB', () => {
  assert.equal(MAX_UPLOAD_FILE_BYTES, 50 * 1024 * 1024);
});

test('folder creation previews one new folder and never replaces an existing path', async (t) => {
  const { root } = await makeWorkspace(t);
  await fs.mkdir(path.join(root, 'parent'));
  const preview = await previewWorkspaceFolder(root, 'parent/new-folder');
  assert.equal(preview.path, 'parent/new-folder');
  assert.equal(preview.parentPath, 'parent');
  assert.equal(preview.exists, false);
  assert.deepEqual(preview.expectedWriteState, { exists: false, targetPath: 'parent/new-folder' });
  await assert.rejects(fs.access(path.join(root, 'parent', 'new-folder')), { code: 'ENOENT' });

  const created = await createWorkspaceFolder(root, 'parent/new-folder', preview.expectedWriteState);
  assert.equal(created.created, true);
  assert.equal((await fs.stat(path.join(root, 'parent', 'new-folder'))).isDirectory(), true);
  await assert.rejects(previewWorkspaceFolder(root, 'parent/new-folder'), /already exists/i);
  await assert.rejects(createWorkspaceFolder(root, 'parent/new-folder'), /already exists/i);
  await assert.rejects(previewWorkspaceFolder(root, 'missing-parent/child'), /does not exist/i);

  const stalePreview = await previewWorkspaceFolder(root, 'parent/stale-folder');
  await fs.mkdir(path.join(root, 'parent', 'stale-folder'));
  await assert.rejects(
    createWorkspaceFolder(root, 'parent/stale-folder', stalePreview.expectedWriteState),
    /changed after approval/i,
  );
});

test('file copy, move, and rename previews bind the source checksum and refuse destination overwrites', async (t) => {
  const { root } = await makeWorkspace(t);
  await fs.mkdir(path.join(root, 'archive'));
  const source = Buffer.from([0, 255, 1, 128, 65, 0]);
  await fs.writeFile(path.join(root, 'artifact.bin'), source);

  const copyPreview = await previewWorkspaceFileOperation(root, 'copy', {
    sourcePath: 'artifact.bin',
    destinationPath: 'archive/copied.bin',
  });
  assert.equal(copyPreview.sourcePath, 'artifact.bin');
  assert.equal(copyPreview.destinationPath, 'archive/copied.bin');
  assert.equal(copyPreview.sourceBytes, source.byteLength);
  assert.match(copyPreview.sourceSha256, /^[a-f0-9]{64}$/);
  assert.equal(copyPreview.destinationExists, false);
  assert.deepEqual(copyPreview.expectedWriteState.destinationExists, false);
  const copied = await copyWorkspaceFile(root, 'artifact.bin', 'archive/copied.bin', copyPreview.expectedWriteState);
  assert.equal(copied.copied, true);
  assert.equal(copied.sha256, copyPreview.sourceSha256);
  assert.deepEqual(await fs.readFile(path.join(root, 'archive', 'copied.bin')), source);
  await assert.rejects(
    copyWorkspaceFile(root, 'artifact.bin', 'archive/copied.bin'),
    /already exists.*never overwritten/i,
  );

  await fs.writeFile(path.join(root, 'stale.bin'), 'before');
  const stalePreview = await previewWorkspaceFileOperation(root, 'copy', {
    sourcePath: 'stale.bin',
    destinationPath: 'archive/stale-copy.bin',
  });
  await fs.writeFile(path.join(root, 'stale.bin'), 'changed');
  await assert.rejects(
    copyWorkspaceFile(root, 'stale.bin', 'archive/stale-copy.bin', stalePreview.expectedWriteState),
    /source file changed after you reviewed/i,
  );
  await assert.rejects(fs.access(path.join(root, 'archive', 'stale-copy.bin')), { code: 'ENOENT' });

  const movePreview = await previewWorkspaceFileOperation(root, 'move', {
    sourcePath: 'artifact.bin',
    destinationPath: 'archive/moved.bin',
  });
  const moved = await moveWorkspaceFile(root, 'artifact.bin', 'archive/moved.bin', movePreview.expectedWriteState);
  assert.equal(moved.moved, true);
  assert.deepEqual(await fs.readFile(path.join(root, 'archive', 'moved.bin')), source);
  await assert.rejects(fs.access(path.join(root, 'artifact.bin')), { code: 'ENOENT' });

  const renamePreview = await previewWorkspaceFileOperation(root, 'rename', {
    sourcePath: 'archive/moved.bin',
    destinationPath: 'archive/renamed.bin',
  });
  const renamed = await renameWorkspaceFile(root, 'archive/moved.bin', 'archive/renamed.bin', renamePreview.expectedWriteState);
  assert.equal(renamed.renamed, true);
  assert.equal(renamed.destinationPath, 'archive/renamed.bin');
  assert.deepEqual(await fs.readFile(path.join(root, 'archive', 'renamed.bin')), source);
  await assert.rejects(fs.access(path.join(root, 'archive', 'moved.bin')), { code: 'ENOENT' });
  await fs.mkdir(path.join(root, 'other'));
  await assert.rejects(previewWorkspaceFileOperation(root, 'rename', {
    sourcePath: 'archive/renamed.bin',
    destinationPath: 'other/renamed.bin',
  }), /same folder/i);
  await assert.rejects(previewWorkspaceFileOperation(root, 'copy', {
    sourcePath: 'archive',
    destinationPath: 'archive/directory-copy',
  }), /regular files only/i);
  await assert.rejects(previewWorkspaceFileOperation(root, 'copy', {
    sourcePath: '.env',
    destinationPath: 'archive/secret-copy',
  }), /protected/i);
});

test('full-computer folder and file previews reject symlink retargeting before approval execution', async (t) => {
  const { parent, root } = await makeWorkspace(t);
  const firstDirectory = path.join(parent, 'external-first');
  const secondDirectory = path.join(parent, 'external-second');
  await fs.mkdir(firstDirectory);
  await fs.mkdir(secondDirectory);
  const firstSource = path.join(firstDirectory, 'source.bin');
  const secondSource = path.join(secondDirectory, 'source.bin');
  await fs.writeFile(firstSource, 'same source bytes');
  await fs.writeFile(secondSource, 'same source bytes');

  const sourceLink = path.join(parent, 'source-link.bin');
  try {
    await fs.symlink(firstSource, sourceLink);
  } catch (error) {
    if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) return t.skip('Symlinks are unavailable in this environment.');
    throw error;
  }
  const sourceDestination = path.join(parent, 'source-copy.bin');
  const sourcePreview = await previewWorkspaceFileOperation(root, 'copy', {
    sourcePath: sourceLink,
    destinationPath: sourceDestination,
  }, { fullComputerAccess: true });
  await fs.unlink(sourceLink);
  await fs.symlink(secondSource, sourceLink);
  await assert.rejects(
    copyWorkspaceFile(root, sourceLink, sourceDestination, sourcePreview.expectedWriteState, { fullComputerAccess: true }),
    /source or destination path changed after you reviewed/i,
  );
  await assert.rejects(fs.access(sourceDestination), { code: 'ENOENT' });

  const directoryLink = path.join(parent, 'directory-link');
  await fs.symlink(firstDirectory, directoryLink, process.platform === 'win32' ? 'junction' : 'dir');
  const folderPreview = await previewWorkspaceFolder(root, path.join(directoryLink, 'new-folder'), { fullComputerAccess: true });
  await fs.unlink(directoryLink);
  await fs.symlink(secondDirectory, directoryLink, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(
    createWorkspaceFolder(root, path.join(directoryLink, 'new-folder'), folderPreview.expectedWriteState, { fullComputerAccess: true }),
    /folder path changed after approval/i,
  );
  await assert.rejects(fs.access(path.join(firstDirectory, 'new-folder')), { code: 'ENOENT' });
  await assert.rejects(fs.access(path.join(secondDirectory, 'new-folder')), { code: 'ENOENT' });

  const destinationLink = path.join(parent, 'destination-link');
  await fs.symlink(firstDirectory, destinationLink, process.platform === 'win32' ? 'junction' : 'dir');
  const destinationPreview = await previewWorkspaceFileOperation(root, 'copy', {
    sourcePath: firstSource,
    destinationPath: path.join(destinationLink, 'destination-copy.bin'),
  }, { fullComputerAccess: true });
  await fs.unlink(destinationLink);
  await fs.symlink(secondDirectory, destinationLink, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(
    copyWorkspaceFile(root, firstSource, path.join(destinationLink, 'destination-copy.bin'), destinationPreview.expectedWriteState, { fullComputerAccess: true }),
    /source or destination path changed after you reviewed/i,
  );
  await assert.rejects(fs.access(path.join(firstDirectory, 'destination-copy.bin')), { code: 'ENOENT' });
  await assert.rejects(fs.access(path.join(secondDirectory, 'destination-copy.bin')), { code: 'ENOENT' });
});

test('shell commands longer than 2,000 characters are not rejected by an app-level character limit', async (t) => {
  const { root } = await makeWorkspace(t);
  const command = `echo ${'x'.repeat(2_200)}`;
  const result = await runWorkspaceCommand(root, command);
  assert.equal(result.exitCode, 0);
  assert.equal(result.stdout.trim(), 'x'.repeat(2_200));
});

test('full-computer access permits absolute paths outside the workspace when explicitly enabled', async (t) => {
  const { parent, root } = await makeWorkspace(t);
  const privateDirectoryInput = path.join(parent, 'private');
  await fs.mkdir(privateDirectoryInput);
  const privateDirectory = await fs.realpath(privateDirectoryInput);
  const privateFile = path.join(privateDirectory, '.env');
  const newFile = path.join(privateDirectory, 'notes.txt');
  await fs.writeFile(privateFile, 'TEST_TOKEN=fixture-only\n');

  await assert.rejects(readForAgent(root, privateFile), /Absolute paths/i);
  await assert.rejects(listWorkspace(root, privateDirectory), /Absolute paths/i);
  await assert.rejects(writeWorkspaceFile(root, newFile, 'outside'), /Absolute paths/i);

  const listed = await listWorkspace(root, privateDirectory, { fullComputerAccess: true });
  assert.equal(listed.path, privateDirectory);
  assert.equal(listed.entries.find((entry) => entry.name === '.env').protected, false);
  const read = await readForAgent(root, privateFile, { fullComputerAccess: true });
  assert.equal(read.path, privateFile);
  assert.equal(read.content, 'TEST_TOKEN=fixture-only\n');
  await assert.rejects(readForAgent(null, 'notes.txt', { fullComputerAccess: true }), /no selected workspace.*absolute path/i);
  const noWorkspaceRead = await readForAgent(null, privateFile, { fullComputerAccess: true });
  assert.equal(noWorkspaceRead.path, privateFile);
  assert.equal(noWorkspaceRead.content, 'TEST_TOKEN=fixture-only\n');
  const noWorkspaceList = await listWorkspace(null, privateDirectory, { fullComputerAccess: true });
  assert.equal(noWorkspaceList.path, privateDirectory);

  const preview = await previewWorkspaceWrite(root, newFile, 'approved outside write\n', { fullComputerAccess: true });
  assert.equal(preview.outsideWorkspace, true);
  assert.equal(preview.path, newFile);
  const written = await writeWorkspaceFile(root, newFile, 'approved outside write\n', null, { fullComputerAccess: true });
  assert.equal(written.path, newFile);
  assert.equal(await fs.readFile(newFile, 'utf8'), 'approved outside write\n');
  const noWorkspaceNewFile = path.join(privateDirectory, 'no-workspace.txt');
  const noWorkspacePreview = await previewWorkspaceWrite(null, noWorkspaceNewFile, 'explicit path write\n', { fullComputerAccess: true });
  assert.equal(noWorkspacePreview.path, noWorkspaceNewFile);
  const noWorkspaceWritten = await writeWorkspaceFile(null, noWorkspaceNewFile, 'explicit path write\n', null, { fullComputerAccess: true });
  assert.equal(noWorkspaceWritten.path, noWorkspaceNewFile);
  assert.equal(await fs.readFile(noWorkspaceNewFile, 'utf8'), 'explicit path write\n');
});
