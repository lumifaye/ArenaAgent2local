import { promises as fs } from 'node:fs';
import { constants as fsConstants, createReadStream } from 'node:fs';
import path from 'node:path';
import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import crypto from 'node:crypto';

const execAsync = promisify(exec);
const MAX_READ_BYTES = 256 * 1024;
const MAX_WRITE_BYTES = 256 * 1024;
export const MAX_UPLOAD_FILE_BYTES = 50 * 1024 * 1024;
const MAX_SEARCH_FILES = 1_200;
const MAX_SEARCH_DIRECTORIES = 2_000;
const MAX_SEARCH_RESULTS = 60;
const MAX_SEARCH_FILE_BYTES = 512 * 1024;
const MAX_COMMAND_OUTPUT_BYTES = 48 * 1024;
const BLOCKED_DIRECTORIES = new Set([
  '.git', '.arena-local', '.aws', '.ssh', '.gnupg', 'node_modules',
  '.venv', 'venv', '__pycache__', '.next', '.nuxt', '.cache', '.local',
  'dist', 'build', 'coverage', 'target',
]);
const SENSITIVE_NAMES = [
  /^\.env(?:\..*)?$/i,
  /^\.npmrc$/i,
  /^\.pypirc$/i,
  /^\.netrc$/i,
  /^\.arena-local-instructions-[a-f0-9-]+\.tmp$/i,
  /^credentials?(?:\..*)?$/i,
  /^id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?$/i,
  /\.(?:pem|key|p12|pfx|kdbx)$/i,
];

export async function resolveWorkspaceRoot(input) {
  const absolute = path.resolve(input);
  const real = await fs.realpath(absolute);
  const stat = await fs.stat(real);
  if (!stat.isDirectory()) throw new Error('Workspace must be a directory.');
  return real;
}

function insideRoot(root, target) {
  if (typeof root !== 'string' || !root) return false;
  const relative = path.relative(root, target);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

function pathSegments(relativePath) {
  return String(relativePath ?? '').split(/[\\/]+/).filter(Boolean);
}

function isSensitiveName(name) {
  return SENSITIVE_NAMES.some((pattern) => pattern.test(name));
}

function assertSafeSegments(relativePath) {
  if (typeof relativePath !== 'string') throw new Error('A relative workspace path is required.');
  if (relativePath.length > 1_000) throw new Error('That path is too long.');
  if (path.isAbsolute(relativePath) || /^[a-z]:[\\/]/i.test(relativePath) || relativePath.startsWith('\\\\')) {
    throw new Error('Absolute paths are outside the workspace.');
  }
  const segments = pathSegments(relativePath);
  if (segments.some((segment) => segment === '..')) throw new Error('Parent-directory paths are not allowed.');
  if (segments.some((segment) => BLOCKED_DIRECTORIES.has(segment.toLowerCase()))) {
    throw new Error('This protected directory is not available to the agent.');
  }
  if (segments.some(isSensitiveName)) throw new Error('This file is protected because it may contain credentials.');
}

export function isProtectedWorkspacePath(relativePath) {
  try { assertSafeSegments(relativePath); return false; }
  catch { return true; }
}

async function lstatWorkspacePath(root, target, allowMissingFinal) {
  const relative = path.relative(root, target);
  const segments = relative ? relative.split(path.sep).filter(Boolean) : [];
  let current = root;
  let info = await fs.lstat(root);
  if (info.isSymbolicLink()) throw new Error('Symbolic links are not followed by the local agent.');
  for (let index = 0; index < segments.length; index += 1) {
    current = path.join(current, segments[index]);
    info = await fs.lstat(current).catch((error) => {
      if (error.code === 'ENOENT' && allowMissingFinal && index === segments.length - 1) return null;
      if (error.code === 'ENOENT') throw new Error('That file or folder does not exist.');
      throw error;
    });
    if (!info) return null;
    if (info.isSymbolicLink()) throw new Error('Symbolic links are not followed by the local agent.');
    if (index < segments.length - 1 && !info.isDirectory()) throw new Error('A parent path is not a folder.');
  }
  return info;
}

export async function resolveWorkspacePath(root, relativePath = '.', { allowMissing = false } = {}) {
  assertSafeSegments(relativePath);
  const target = path.resolve(root, relativePath || '.');
  if (!insideRoot(root, target)) throw new Error('That path is outside the workspace.');
  const stat = await lstatWorkspacePath(root, target, allowMissing);
  if (!stat && allowMissing) {
    const parent = path.dirname(target);
    const parentStat = await lstatWorkspacePath(root, parent, false);
    if (!parentStat.isDirectory()) throw new Error('The parent path is not a directory.');
    return target;
  }
  const real = await fs.realpath(target);
  if (!insideRoot(root, real)) throw new Error('That path is outside the workspace.');
  return real;
}

async function resolveComputerPath(root, filePath, { allowMissing = false } = {}) {
  if (typeof filePath !== 'string' || !filePath.trim()) throw new Error('A file path is required.');
  if (filePath.length > 1_000) throw new Error('That path is too long.');
  if (filePath.includes('\0')) throw new Error('File paths cannot contain null characters.');
  const isAbsolute = path.isAbsolute(filePath);
  if (!root && !isAbsolute) {
    throw new Error('Full-computer mode has no selected workspace; use an explicit absolute path.');
  }
  const target = isAbsolute ? path.resolve(filePath) : path.resolve(root, filePath);
  if (!isAbsolute && !insideRoot(root, target)) {
    throw new Error('Use an absolute path to access a location outside the selected workspace.');
  }
  try {
    return await fs.realpath(target);
  } catch (error) {
    if (!allowMissing || error.code !== 'ENOENT') {
      if (error.code === 'ENOENT') throw new Error('That file or folder does not exist.');
      throw error;
    }
    const parent = await fs.realpath(path.dirname(target)).catch((parentError) => {
      if (parentError.code === 'ENOENT') throw new Error('The parent folder does not exist.');
      throw parentError;
    });
    const parentInfo = await fs.stat(parent);
    if (!parentInfo.isDirectory()) throw new Error('The parent path is not a folder.');
    return path.join(parent, path.basename(target));
  }
}

async function resolveAgentPath(root, filePath, options = {}) {
  return options.fullComputerAccess
    ? resolveComputerPath(root, filePath, options)
    : resolveWorkspacePath(root, filePath, options);
}

function isHiddenOrIgnored(name) {
  return BLOCKED_DIRECTORIES.has(name.toLowerCase()) || isSensitiveName(name);
}

function relativeToRoot(root, target) {
  return path.relative(root, target).split(path.sep).join('/');
}

function pathForAgent(root, target) {
  return insideRoot(root, target) ? (relativeToRoot(root, target) || '.') : target;
}

function checkTextFile(buffer) {
  if (buffer.includes(0)) throw new Error('Binary files are not available to the agent.');
  return buffer.toString('utf8');
}

export async function listWorkspace(root, relativePath = '.', options = {}) {
  const fullComputerAccess = options.fullComputerAccess === true;
  const directory = await resolveAgentPath(root, relativePath || '.', { fullComputerAccess });
  const stat = await fs.stat(directory);
  if (!stat.isDirectory()) throw new Error('That path is not a folder.');
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const output = [];
  for (const entry of entries) {
    if (entry.name === '.' || entry.name === '..' || (!fullComputerAccess && BLOCKED_DIRECTORIES.has(entry.name.toLowerCase()))) continue;
    const entryPath = path.join(directory, entry.name);
    const info = await fs.lstat(entryPath).catch(() => null);
    if (!info) continue;
    const sensitive = isSensitiveName(entry.name);
    output.push({
      name: entry.name,
      path: pathForAgent(root, entryPath),
      type: info.isDirectory() ? 'directory' : info.isFile() ? 'file' : info.isSymbolicLink() ? 'symlink' : 'other',
      size: info.isFile() ? info.size : null,
      modifiedAt: info.mtime.toISOString(),
      protected: !fullComputerAccess && (sensitive || info.isSymbolicLink()),
    });
  }
  output.sort((a, b) => {
    if (a.type === 'directory' && b.type !== 'directory') return -1;
    if (a.type !== 'directory' && b.type === 'directory') return 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });
  return { path: pathForAgent(root, directory), entries: output.slice(0, 300), truncated: output.length > 300 };
}

export async function readWorkspaceFile(root, relativePath) {
  const target = await resolveWorkspacePath(root, relativePath);
  const stat = await fs.stat(target);
  if (!stat.isFile()) throw new Error('That path is not a regular file.');
  if (stat.size > MAX_READ_BYTES) throw new Error(`Files larger than ${Math.round(MAX_READ_BYTES / 1024)} KB are not opened in the browser.`);
  const content = checkTextFile(await fs.readFile(target));
  return { path: relativeToRoot(root, target), content, bytes: stat.size };
}

export async function readForAgent(root, relativePath, options = {}) {
  const target = await resolveAgentPath(root, relativePath, options);
  const stat = await fs.stat(target);
  if (!stat.isFile()) throw new Error('That path is not a regular file.');
  if (stat.size > MAX_READ_BYTES) throw new Error(`File is too large to read (limit ${Math.round(MAX_READ_BYTES / 1024)} KB).`);
  const content = checkTextFile(await fs.readFile(target));
  return { path: pathForAgent(root, target), bytes: stat.size, content };
}

export async function downloadWorkspaceFile(root, relativePath, options = {}) {
  const target = await resolveAgentPath(root, relativePath, options);
  const before = await fs.lstat(target);
  if (!before.isFile()) throw new Error('That path is not a regular file.');
  if (before.size > MAX_UPLOAD_FILE_BYTES) {
    throw new Error(`Downloads are limited to ${Math.round(MAX_UPLOAD_FILE_BYTES / (1024 * 1024))} MB per file.`);
  }

  const chunks = [];
  const hash = crypto.createHash('sha256');
  let bytes = 0;
  for await (const chunk of createReadStream(target, { highWaterMark: 256 * 1024 })) {
    bytes += chunk.byteLength;
    if (bytes > MAX_UPLOAD_FILE_BYTES) {
      throw new Error(`Downloads are limited to ${Math.round(MAX_UPLOAD_FILE_BYTES / (1024 * 1024))} MB per file.`);
    }
    chunks.push(chunk);
    hash.update(chunk);
  }

  const after = await fs.lstat(target);
  const resolvedAfter = await fs.realpath(target);
  if (!after.isFile() || before.dev !== after.dev || before.ino !== after.ino
    || before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs
    || bytes !== before.size || !sameFilePath(target, resolvedAfter)) {
    throw new Error('The source file changed while it was being transferred. Try again.');
  }
  const content = Buffer.concat(chunks, bytes);
  chunks.length = 0;
  return {
    path: pathForAgent(root, target),
    bytes,
    sha256: hash.digest('hex'),
    contentBase64: content.toString('base64'),
  };
}

export async function searchWorkspace(root, query, relativePath = '.', options = {}) {
  if (typeof query !== 'string' || !query.trim()) throw new Error('A non-empty search query is required.');
  if (query.length > 300) throw new Error('Search queries must be 300 characters or fewer.');
  const fullComputerAccess = options.fullComputerAccess === true;
  const start = await resolveAgentPath(root, relativePath || '.', { fullComputerAccess });
  const startStat = await fs.stat(start);
  const files = [];
  let visited = 0;
  let visitedDirectories = 0;

  async function walk(directory) {
    if (visited >= MAX_SEARCH_FILES || visitedDirectories >= MAX_SEARCH_DIRECTORIES) return;
    visitedDirectories += 1;
    const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (visited >= MAX_SEARCH_FILES || visitedDirectories >= MAX_SEARCH_DIRECTORIES) return;
      if (entry.isSymbolicLink() || (!fullComputerAccess && isHiddenOrIgnored(entry.name))) continue;
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        await walk(absolute);
      } else if (entry.isFile()) {
        visited += 1;
        files.push(absolute);
      }
    }
  }

  if (startStat.isDirectory()) await walk(start);
  else if (startStat.isFile()) files.push(start);
  else throw new Error('Search works on regular files and folders only.');

  const needle = query.toLocaleLowerCase();
  const matches = [];
  for (const file of files) {
    if (matches.length >= MAX_SEARCH_RESULTS) break;
    const stat = await fs.stat(file).catch(() => null);
    if (!stat || stat.size > MAX_SEARCH_FILE_BYTES) continue;
    const buffer = await fs.readFile(file).catch(() => null);
    if (!buffer || buffer.includes(0)) continue;
    const lines = buffer.toString('utf8').split(/\r?\n/);
    for (let index = 0; index < lines.length; index += 1) {
      if (lines[index].toLocaleLowerCase().includes(needle)) {
        const line = lines[index].trim();
        matches.push({ path: pathForAgent(root, file), line: index + 1, snippet: line.slice(0, 220) });
        if (matches.length >= MAX_SEARCH_RESULTS) break;
      }
    }
  }
  return {
    query,
    matches,
    filesScanned: visited,
    truncated: visited >= MAX_SEARCH_FILES || visitedDirectories >= MAX_SEARCH_DIRECTORIES || matches.length >= MAX_SEARCH_RESULTS,
  };
}

export async function writeWorkspaceFile(root, relativePath, content, expectedState = null, options = {}) {
  if (typeof content !== 'string') throw new Error('File content must be text.');
  const byteLength = Buffer.byteLength(content, 'utf8');
  if (byteLength > MAX_WRITE_BYTES) throw new Error(`Writes are limited to ${Math.round(MAX_WRITE_BYTES / 1024)} KB.`);
  const fullComputerAccess = options.fullComputerAccess === true;
  const target = await resolveAgentPath(root, relativePath, { allowMissing: true, fullComputerAccess });
  const oldInfo = await fs.lstat(target).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (oldInfo?.isDirectory()) throw new Error('A folder cannot be overwritten with a file.');
  if (expectedState) {
    if (Boolean(oldInfo) !== expectedState.exists) throw new Error('The file changed after you reviewed it. Request a fresh diff before approving this write.');
    if (oldInfo && (await readForAgent(root, relativePath, { fullComputerAccess })).content !== expectedState.before) {
      throw new Error('The file changed after you reviewed it. Request a fresh diff before approving this write.');
    }
  }
  const mode = oldInfo?.mode ? oldInfo.mode & 0o777 : (fullComputerAccess && !insideRoot(root, target) ? 0o600 : 0o644);
  const temporary = `${target}.arena-local-${crypto.randomBytes(6).toString('hex')}.tmp`;
  let handle;
  try {
    handle = await fs.open(temporary, 'wx', mode);
    await handle.writeFile(content, 'utf8');
    await handle.sync();
    await handle.close();
    handle = null;
    await fs.rename(temporary, target);
  } catch (error) {
    await handle?.close().catch(() => {});
    await fs.unlink(temporary).catch(() => {});
    throw error;
  }
  return { path: pathForAgent(root, target), bytes: byteLength, written: true };
}

export async function previewWorkspaceWrite(root, relativePath, content, options = {}) {
  if (typeof content !== 'string') throw new Error('File content must be text.');
  if (Buffer.byteLength(content, 'utf8') > MAX_WRITE_BYTES) throw new Error(`Writes are limited to ${Math.round(MAX_WRITE_BYTES / 1024)} KB.`);
  const fullComputerAccess = options.fullComputerAccess === true;
  const target = await resolveAgentPath(root, relativePath, { allowMissing: true, fullComputerAccess });
  const info = await fs.lstat(target).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (info?.isDirectory()) throw new Error('A folder cannot be overwritten with a file.');
  const before = info ? (await readForAgent(root, relativePath, { fullComputerAccess })).content : '';
  return {
    path: pathForAgent(root, target),
    outsideWorkspace: !insideRoot(root, target),
    before,
    after: content,
    exists: Boolean(info),
    truncated: false,
  };
}

export async function prepareWorkspaceEdit(root, relativePath, edits, options = {}) {
  if (!Array.isArray(edits) || edits.length < 1 || edits.length > 100) {
    throw new Error('Provide between 1 and 100 exact-text edit operations.');
  }
  const original = await readForAgent(root, relativePath, options);
  let content = original.content;
  for (let index = 0; index < edits.length; index += 1) {
    const edit = edits[index];
    if (!edit || typeof edit !== 'object' || typeof edit.find !== 'string' || !edit.find.length || typeof edit.replace !== 'string') {
      throw new Error(`Edit ${index + 1} needs non-empty find text and string replacement text.`);
    }
    if (edit.find.includes('\0') || edit.replace.includes('\0')) throw new Error(`Edit ${index + 1} cannot contain null characters.`);
    const first = content.indexOf(edit.find);
    if (first === -1) throw new Error(`Edit ${index + 1} could not find its exact text. Read the latest file and retry with fresh context.`);
    if (edit.replaceAll === true) {
      content = content.split(edit.find).join(edit.replace);
    } else {
      const second = content.indexOf(edit.find, first + edit.find.length);
      if (second !== -1) throw new Error(`Edit ${index + 1} matched more than once. Provide a more specific find string or set replaceAll:true deliberately.`);
      content = `${content.slice(0, first)}${edit.replace}${content.slice(first + edit.find.length)}`;
    }
    if (Buffer.byteLength(content, 'utf8') > MAX_WRITE_BYTES) {
      throw new Error(`The edited file would exceed ${Math.round(MAX_WRITE_BYTES / 1024)} KB.`);
    }
  }
  return {
    content,
    expectedWriteState: { exists: true, before: original.content },
    preview: {
      path: original.path,
      outsideWorkspace: path.isAbsolute(original.path) && (!root || !insideRoot(root, original.path)),
      before: original.content,
      after: content,
      exists: true,
      truncated: false,
    },
  };
}

async function hashFile(filePath) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
}

function uploadFileState(info, sha256) {
  return { exists: Boolean(info), bytes: info?.size ?? 0, sha256: sha256 || null };
}

export async function previewWorkspaceUpload(root, relativePath, content, options = {}) {
  if (!Buffer.isBuffer(content)) throw new Error('Upload content must be a byte buffer.');
  if (content.byteLength > MAX_UPLOAD_FILE_BYTES) throw new Error(`Uploads are limited to ${Math.round(MAX_UPLOAD_FILE_BYTES / (1024 * 1024))} MB.`);
  const fullComputerAccess = options.fullComputerAccess === true;
  const target = await resolveAgentPath(root, relativePath, { allowMissing: true, fullComputerAccess });
  const info = await fs.lstat(target).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (info?.isDirectory()) throw new Error('A folder cannot be overwritten with an uploaded file.');
  const beforeSha256 = info ? await hashFile(target) : null;
  const afterSha256 = crypto.createHash('sha256').update(content).digest('hex');
  return {
    path: pathForAgent(root, target),
    outsideWorkspace: !insideRoot(root, target),
    exists: Boolean(info),
    beforeBytes: info?.size ?? 0,
    beforeSha256,
    afterBytes: content.byteLength,
    afterSha256,
    expectedWriteState: uploadFileState(info, beforeSha256),
  };
}

function sameFilePath(first, second) {
  const normalizedFirst = path.resolve(first);
  const normalizedSecond = path.resolve(second);
  return process.platform === 'win32'
    ? normalizedFirst.toLowerCase() === normalizedSecond.toLowerCase()
    : normalizedFirst === normalizedSecond;
}

function matchesPresentedPath(root, target, expectedPath) {
  if (typeof expectedPath !== 'string') return false;
  if (path.isAbsolute(expectedPath)) return sameFilePath(target, expectedPath);
  return Boolean(root) && pathForAgent(root, target) === expectedPath;
}

async function statIfPresent(target) {
  return fs.lstat(target).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
}

async function stableRegularFileSnapshot(target) {
  const before = await fs.lstat(target);
  if (!before.isFile()) throw new Error('Copy, move, and rename tools support regular files only.');
  const sha256 = await hashFile(target);
  const after = await fs.lstat(target);
  if (!after.isFile() || before.dev !== after.dev || before.ino !== after.ino
    || before.size !== after.size || before.mtimeMs !== after.mtimeMs) {
    throw new Error('The source file changed while its preview was being prepared. Try again.');
  }
  return { info: after, bytes: after.size, sha256 };
}

async function inspectFileOperation(root, operation, args, options = {}, expectedState = null) {
  if (!['copy', 'move', 'rename'].includes(operation)) throw new Error('Unsupported file operation.');
  const fullComputerAccess = options.fullComputerAccess === true;
  const sourceTarget = await resolveAgentPath(root, args.sourcePath, { fullComputerAccess });
  const destinationTarget = await resolveAgentPath(root, args.destinationPath, { allowMissing: true, fullComputerAccess });
  const sourcePath = pathForAgent(root, sourceTarget);
  const destinationPath = pathForAgent(root, destinationTarget);
  if (expectedState && (!matchesPresentedPath(root, sourceTarget, expectedState.sourcePath)
    || !matchesPresentedPath(root, destinationTarget, expectedState.destinationPath))) {
    throw new Error('A source or destination path changed after you reviewed this operation. Request a fresh approval preview.');
  }
  if (sameFilePath(sourceTarget, destinationTarget)) throw new Error('The source and destination must be different paths.');
  if (operation === 'rename' && !sameFilePath(path.dirname(sourceTarget), path.dirname(destinationTarget))) {
    throw new Error('rename_file only changes a file name in the same folder. Use move_file to change folders.');
  }
  const source = await stableRegularFileSnapshot(sourceTarget);
  const destination = await statIfPresent(destinationTarget);
  if (destination) {
    if (expectedState) throw new Error('The destination changed after you reviewed this operation. Request a fresh approval preview.');
    throw new Error('A file or folder already exists at the destination. Choose a new destination; existing items are never overwritten.');
  }
  const expectedSource = expectedState?.source;
  if (expectedSource && (source.bytes !== expectedSource.bytes || source.sha256 !== expectedSource.sha256)) {
    throw new Error('The source file changed after you reviewed this operation. Request a fresh approval preview.');
  }
  return {
    sourceTarget,
    destinationTarget,
    source,
    sourcePath,
    destinationPath,
    outsideWorkspace: !insideRoot(root, sourceTarget) || !insideRoot(root, destinationTarget),
  };
}

export async function previewWorkspaceFolder(root, relativePath, options = {}) {
  const fullComputerAccess = options.fullComputerAccess === true;
  const target = await resolveAgentPath(root, relativePath, { allowMissing: true, fullComputerAccess });
  if (await statIfPresent(target)) throw new Error('A file or folder already exists at that path. Choose a new folder name.');
  const parent = path.dirname(target);
  const parentInfo = await fs.stat(parent).catch((error) => {
    if (error.code === 'ENOENT') throw new Error('The parent folder does not exist. Create or choose an existing parent first.');
    throw error;
  });
  if (!parentInfo.isDirectory()) throw new Error('The parent path is not a folder.');
  return {
    path: pathForAgent(root, target),
    parentPath: pathForAgent(root, parent),
    outsideWorkspace: !insideRoot(root, target),
    exists: false,
    expectedWriteState: { exists: false, targetPath: pathForAgent(root, target) },
  };
}

export async function createWorkspaceFolder(root, relativePath, expectedState = null, options = {}) {
  const fullComputerAccess = options.fullComputerAccess === true;
  const target = await resolveAgentPath(root, relativePath, { allowMissing: true, fullComputerAccess });
  if (expectedState && !matchesPresentedPath(root, target, expectedState.targetPath)) {
    throw new Error('That folder path changed after approval. Request a fresh approval preview.');
  }
  const info = await statIfPresent(target);
  if (expectedState && expectedState.exists !== Boolean(info)) {
    throw new Error('That folder path changed after approval. Request a fresh approval preview.');
  }
  if (info) throw new Error('A file or folder already exists at that path. Choose a new folder name.');
  const mode = fullComputerAccess && !insideRoot(root, target) ? 0o700 : 0o755;
  try {
    await fs.mkdir(target, { mode });
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('A file or folder already exists at that path. Choose a new folder name.');
    throw error;
  }
  return { path: pathForAgent(root, target), created: true };
}

export async function previewWorkspaceFileOperation(root, operation, args, options = {}) {
  const inspected = await inspectFileOperation(root, operation, args, options);
  return {
    operation,
    sourcePath: inspected.sourcePath,
    destinationPath: inspected.destinationPath,
    outsideWorkspace: inspected.outsideWorkspace,
    sourceBytes: inspected.source.bytes,
    sourceSha256: inspected.source.sha256,
    destinationExists: false,
    expectedWriteState: {
      sourcePath: inspected.sourcePath,
      destinationPath: inspected.destinationPath,
      source: { bytes: inspected.source.bytes, sha256: inspected.source.sha256 },
      destinationExists: false,
    },
  };
}

export async function copyWorkspaceFile(root, sourcePath, destinationPath, expectedState = null, options = {}) {
  const inspected = await inspectFileOperation(root, 'copy', { sourcePath, destinationPath }, options, expectedState);
  try {
    await fs.copyFile(inspected.sourceTarget, inspected.destinationTarget, fsConstants.COPYFILE_EXCL);
  } catch (error) {
    if (error.code === 'EEXIST') {
      throw new Error(expectedState
        ? 'The destination changed after you reviewed this operation. Request a fresh approval preview.'
        : 'A file or folder already exists at the destination. Choose a new destination; existing items are never overwritten.');
    }
    throw error;
  }
  let createdInfo = null;
  try {
    const copied = await stableRegularFileSnapshot(inspected.destinationTarget);
    createdInfo = copied.info;
    const sourceNow = await stableRegularFileSnapshot(inspected.sourceTarget);
    if (copied.bytes !== inspected.source.bytes || copied.sha256 !== inspected.source.sha256
      || sourceNow.bytes !== inspected.source.bytes || sourceNow.sha256 !== inspected.source.sha256) {
      throw new Error('The source changed while it was being copied. The new copy was removed; request a fresh preview.');
    }
    return {
      sourcePath: inspected.sourcePath,
      destinationPath: inspected.destinationPath,
      bytes: copied.bytes,
      sha256: copied.sha256,
      copied: true,
    };
  } catch (error) {
    if (createdInfo) {
      await fs.lstat(inspected.destinationTarget).then((current) => {
        if (current.dev === createdInfo.dev && current.ino === createdInfo.ino) return fs.unlink(inspected.destinationTarget);
        return undefined;
      }).catch(() => {});
    }
    throw error;
  }
}

async function moveInspectedFile(inspected, expectedState) {
  const { sourceTarget, destinationTarget, source } = inspected;
  let linked = false;
  try {
    await fs.link(sourceTarget, destinationTarget);
    linked = true;
  } catch (error) {
    if (error.code === 'EEXIST') {
      throw new Error(expectedState
        ? 'The destination changed after you reviewed this operation. Request a fresh approval preview.'
        : 'A file or folder already exists at the destination. Choose a new destination; existing items are never overwritten.');
    }
    if (!['EXDEV', 'EPERM', 'ENOTSUP', 'EOPNOTSUPP'].includes(error.code)) throw error;
  }

  if (linked) {
    let createdLinkInfo = null;
    try {
      createdLinkInfo = await fs.lstat(destinationTarget);
      const [destinationNow, sourceNow] = await Promise.all([
        stableRegularFileSnapshot(destinationTarget),
        stableRegularFileSnapshot(sourceTarget),
      ]);
      if (sourceNow.info.dev !== source.info.dev || sourceNow.info.ino !== source.info.ino
        || destinationNow.info.dev !== source.info.dev || destinationNow.info.ino !== source.info.ino
        || destinationNow.bytes !== source.bytes || destinationNow.sha256 !== source.sha256
        || sourceNow.bytes !== source.bytes || sourceNow.sha256 !== source.sha256) {
        throw new Error('The source changed while it was being moved. The destination link was removed; request a fresh preview.');
      }
      const sourceBeforeUnlink = await fs.lstat(sourceTarget);
      if (!sourceBeforeUnlink.isFile() || sourceBeforeUnlink.dev !== source.info.dev || sourceBeforeUnlink.ino !== source.info.ino) {
        throw new Error('The source path changed while it was being moved. The destination link was removed; request a fresh preview.');
      }
      await fs.unlink(sourceTarget);
      return { bytes: source.bytes, sha256: source.sha256 };
    } catch (error) {
      if (createdLinkInfo?.isFile()) {
        await fs.lstat(destinationTarget).then((current) => {
          if (current.isFile() && current.dev === createdLinkInfo.dev && current.ino === createdLinkInfo.ino) return fs.unlink(destinationTarget);
          return undefined;
        }).catch(() => {});
      }
      throw error;
    }
  }

  try {
    await fs.copyFile(sourceTarget, destinationTarget, fsConstants.COPYFILE_EXCL);
  } catch (error) {
    if (error.code === 'EEXIST') {
      throw new Error(expectedState
        ? 'The destination changed after you reviewed this operation. Request a fresh approval preview.'
        : 'A file or folder already exists at the destination. Choose a new destination; existing items are never overwritten.');
    }
    throw error;
  }
  let copiedInfo = null;
  try {
    const [destinationNow, sourceNow] = await Promise.all([
      stableRegularFileSnapshot(destinationTarget),
      stableRegularFileSnapshot(sourceTarget),
    ]);
    copiedInfo = destinationNow.info;
    if (destinationNow.bytes !== source.bytes || destinationNow.sha256 !== source.sha256
      || sourceNow.info.dev !== source.info.dev || sourceNow.info.ino !== source.info.ino
      || sourceNow.bytes !== source.bytes || sourceNow.sha256 !== source.sha256) {
      throw new Error('The source changed while it was being moved. The new copy was removed; request a fresh preview.');
    }
    const sourceBeforeUnlink = await fs.lstat(sourceTarget);
    if (!sourceBeforeUnlink.isFile() || sourceBeforeUnlink.dev !== source.info.dev || sourceBeforeUnlink.ino !== source.info.ino) {
      throw new Error('The source path changed while it was being moved. The new copy was removed; request a fresh preview.');
    }
    await fs.unlink(sourceTarget);
    return { bytes: destinationNow.bytes, sha256: destinationNow.sha256 };
  } catch (error) {
    await fs.lstat(destinationTarget).then((current) => {
      if (current.dev === copiedInfo.dev && current.ino === copiedInfo.ino) return fs.unlink(destinationTarget);
      return undefined;
    }).catch(() => {});
    throw error;
  }
}

export async function moveWorkspaceFile(root, sourcePath, destinationPath, expectedState = null, options = {}) {
  const inspected = await inspectFileOperation(root, 'move', { sourcePath, destinationPath }, options, expectedState);
  const moved = await moveInspectedFile(inspected, expectedState);
  return {
    sourcePath: inspected.sourcePath,
    destinationPath: inspected.destinationPath,
    bytes: moved.bytes,
    sha256: moved.sha256,
    moved: true,
  };
}

export async function renameWorkspaceFile(root, sourcePath, destinationPath, expectedState = null, options = {}) {
  const inspected = await inspectFileOperation(root, 'rename', { sourcePath, destinationPath }, options, expectedState);
  const renamed = await moveInspectedFile(inspected, expectedState);
  return {
    sourcePath: inspected.sourcePath,
    destinationPath: inspected.destinationPath,
    bytes: renamed.bytes,
    sha256: renamed.sha256,
    renamed: true,
  };
}

export async function writeWorkspaceUpload(root, relativePath, content, expectedState = null, options = {}) {
  if (!Buffer.isBuffer(content)) throw new Error('Upload content must be a byte buffer.');
  if (content.byteLength > MAX_UPLOAD_FILE_BYTES) throw new Error(`Uploads are limited to ${Math.round(MAX_UPLOAD_FILE_BYTES / (1024 * 1024))} MB.`);
  const fullComputerAccess = options.fullComputerAccess === true;
  const target = await resolveAgentPath(root, relativePath, { allowMissing: true, fullComputerAccess });
  const oldInfo = await fs.lstat(target).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (oldInfo?.isDirectory()) throw new Error('A folder cannot be overwritten with an uploaded file.');
  if (expectedState) {
    if (Boolean(oldInfo) !== expectedState.exists) throw new Error('The file changed after you reviewed the upload. Request a fresh approval preview.');
    if (oldInfo) {
      const currentHash = await hashFile(target);
      if (oldInfo.size !== expectedState.bytes || currentHash !== expectedState.sha256) {
        throw new Error('The file changed after you reviewed the upload. Request a fresh approval preview.');
      }
    }
  }
  const mode = oldInfo?.mode ? oldInfo.mode & 0o777 : (fullComputerAccess && !insideRoot(root, target) ? 0o600 : 0o644);
  const temporary = `${target}.arena-local-${crypto.randomBytes(6).toString('hex')}.tmp`;
  let handle;
  try {
    handle = await fs.open(temporary, 'wx', mode);
    await handle.writeFile(content);
    await handle.sync();
    await handle.close();
    handle = null;
    await fs.rename(temporary, target);
  } catch (error) {
    await handle?.close().catch(() => {});
    await fs.unlink(temporary).catch(() => {});
    throw error;
  }
  const sha256 = crypto.createHash('sha256').update(content).digest('hex');
  return { path: pathForAgent(root, target), bytes: content.byteLength, sha256, written: true };
}

export async function runWorkspaceCommand(root, command, explicitCwd = null) {
  if (typeof command !== 'string' || !command.trim()) throw new Error('A non-empty command is required.');
  if (command.includes('\0')) throw new Error('Commands cannot contain null characters.');

  let cwd;
  let reportedCwd = '.';
  if (root) {
    if (explicitCwd !== null && explicitCwd !== undefined) {
      throw new Error('A working directory cannot be overridden while a workspace is selected.');
    }
    cwd = await fs.realpath(root);
  } else {
    if (typeof explicitCwd !== 'string' || !path.isAbsolute(explicitCwd)) {
      throw new Error('Full-computer mode has no selected workspace; provide an explicit absolute cwd for shell commands.');
    }
    cwd = await fs.realpath(explicitCwd);
    reportedCwd = cwd;
  }
  const cwdInfo = await fs.stat(cwd);
  if (!cwdInfo.isDirectory()) throw new Error('The command working directory must be a folder.');

  // Keep unrelated application secrets out of child-process environments. This is not a sandbox:
  // an approved shell command still runs as the current OS user and can access that user's files.
  const safeEnvironment = {};
  for (const key of ['PATH', 'HOME', 'USER', 'LOGNAME', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL', 'TERM', 'SYSTEMROOT', 'WINDIR', 'PATHEXT']) {
    if (process.env[key] !== undefined) safeEnvironment[key] = process.env[key];
  }

  try {
    const { stdout, stderr } = await execAsync(command, {
      cwd,
      env: safeEnvironment,
      timeout: 30_000,
      maxBuffer: MAX_COMMAND_OUTPUT_BYTES,
      windowsHide: true,
    });
    return { command, cwd: reportedCwd, exitCode: 0, stdout, stderr };
  } catch (error) {
    return {
      command,
      cwd: reportedCwd,
      exitCode: Number.isInteger(error.code) ? error.code : null,
      stdout: String(error.stdout ?? '').slice(0, MAX_COMMAND_OUTPUT_BYTES / 2),
      stderr: String(error.stderr ?? '').slice(0, MAX_COMMAND_OUTPUT_BYTES / 2),
      timedOut: error.killed === true,
      error: error.killed ? 'Command timed out after 30 seconds.' : (error.message || 'Command failed.'),
    };
  }
}

export async function executeReadTool(root, name, args, options = {}) {
  const scopeOptions = { fullComputerAccess: options.fullComputerAccess === true };
  switch (name) {
    case 'list_files':
      return listWorkspace(root, args.path || '.', scopeOptions);
    case 'read_file':
      return readForAgent(root, args.path, scopeOptions);
    case 'download_file':
      return downloadWorkspaceFile(root, args.path, scopeOptions);
    case 'search_text':
      return searchWorkspace(root, args.query, args.path || '.', scopeOptions);
    default:
      throw new Error(`Unknown read-only tool: ${name}`);
  }
}

export async function executeMutationTool(root, name, args, options = {}) {
  switch (name) {
    case 'write_file':
      return writeWorkspaceFile(root, args.path, args.content, options.expectedWriteState || null, {
        fullComputerAccess: options.fullComputerAccess === true,
      });
    case 'create_folder':
      return createWorkspaceFolder(root, args.path, options.expectedWriteState || null, {
        fullComputerAccess: options.fullComputerAccess === true,
      });
    case 'copy_file':
      return copyWorkspaceFile(root, args.sourcePath, args.destinationPath, options.expectedWriteState || null, {
        fullComputerAccess: options.fullComputerAccess === true,
      });
    case 'move_file':
      return moveWorkspaceFile(root, args.sourcePath, args.destinationPath, options.expectedWriteState || null, {
        fullComputerAccess: options.fullComputerAccess === true,
      });
    case 'rename_file':
      return renameWorkspaceFile(root, args.sourcePath, args.destinationPath, options.expectedWriteState || null, {
        fullComputerAccess: options.fullComputerAccess === true,
      });
    case 'run_command':
      return runWorkspaceCommand(root, args.command, options.cwd ?? args.cwd ?? null);
    default:
      throw new Error(`Unknown change tool: ${name}`);
  }
}

export function actionFingerprint(name, args) {
  return crypto.createHash('sha256').update(JSON.stringify({ name, args })).digest('hex');
}

export const READ_TOOLS = new Set(['list_files', 'read_file', 'download_file', 'search_text']);
export const CHANGE_TOOLS = new Set(['write_file', 'edit_file', 'upload_file', 'create_folder', 'copy_file', 'move_file', 'rename_file', 'run_command']);
