#!/usr/bin/env node
// Attach a file to the GitHub release for a tag, creating the release first if it doesn't exist.
// Used by codemagic.yaml (Android APK and iOS IPA), which can finish in either order.
// Usage: GITHUB_TOKEN=... node tools/publish-release.mjs <tag> <file>
// The release text comes from release-notes/<tag>.md when it exists, else GitHub's generated notes.
// A file with the same name already on the release is replaced.
import { readFile, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = process.env.GITHUB_REPO ?? 'ShadyArc/Dealz';
const [tag, file] = process.argv.slice(2);
const token = process.env.GITHUB_TOKEN;
if (!tag || !file) throw new Error('usage: publish-release.mjs <tag> <file>');
if (!token) throw new Error('GITHUB_TOKEN is not set (Codemagic: environment group "github")');

const headers = { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' };

async function gh(method, url, body, extra = {}) {
  const res = await fetch(url.startsWith('https://') ? url : `https://api.github.com/repos/${REPO}${url}`, {
    method,
    headers: { ...headers, ...extra },
    body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body),
  });
  if (res.status === 404 && method === 'GET') return null;
  if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}

async function getOrCreateRelease() {
  const found = await gh('GET', `/releases/tags/${encodeURIComponent(tag)}`);
  if (found) return found;
  const notesFile = join(dirname(fileURLToPath(import.meta.url)), '..', 'release-notes', `${tag}.md`);
  const notes = await readFile(notesFile, 'utf8').catch(() => null);
  try {
    return await gh('POST', '/releases', {
      tag_name: tag,
      name: `Dealz ${tag}`,
      ...(notes ? { body: notes } : { generate_release_notes: true }),
    });
  } catch (e) {
    // The other workflow created it in the meantime.
    const again = await gh('GET', `/releases/tags/${encodeURIComponent(tag)}`);
    if (again) return again;
    throw e;
  }
}

const release = await getOrCreateRelease();
const name = basename(file);
for (const asset of release.assets ?? []) {
  if (asset.name === name) await gh('DELETE', `/releases/assets/${asset.id}`);
}
const data = await readFile(file);
const uploadUrl = release.upload_url.replace(/\{.*\}$/, '') + `?name=${encodeURIComponent(name)}`;
await gh('POST', uploadUrl, data, { 'content-type': 'application/octet-stream', 'content-length': String((await stat(file)).size) });
console.log(`Attached ${name} to ${release.html_url}`);
