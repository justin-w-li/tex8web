// The check of the writers' image, the last stage of the Dockerfile: it
// builds the image from this checkout, and in it, with the network off and
// as the current user, builds the PDF and page of test-photo.tex in a
// scratch directory, as DOCUMENTATION.md, "Building with Docker", says.
// Needs Docker, so it is not part of npm test; CI runs it on x86_64 and
// arm64 (.github/workflows/image.yml).
//   node test/image.mjs [image]
// With an image's name, it checks that image, built from this checkout,
// and builds none: the publishing workflow checks the image it pushes
// (.github/workflows/publish-image.yml).
// It passes when the image holds only node_modules and the files git
// tracks among those .dockerignore lists, the page has its math typeset
// and the PDF beside it, and no file of the page names a CDN. Each docker
// call has a deadline.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

const built = process.argv[2];
const image = built ?? 'tex8web-image-test';
const failures = [];
const check = (ok, message) => { if (!ok) failures.push(message); };

// runs docker, killed after seconds; throws if it fails
function docker(args, seconds, options = {}) {
  const result = spawnSync('docker', args, { encoding: 'utf8', timeout: seconds * 1000, killSignal: 'SIGKILL', ...options });
  if (result.error || result.status !== 0) {
    throw new Error(result.error?.code === 'ETIMEDOUT' ? `docker ${args[0]} did not end in ${seconds} s`
      : `docker ${args[0]} failed: ${result.error?.message ?? result.stderr ?? ''}`);
  }
  return result.stdout;
}

// (the first build pulls TeX Live's image, of several GB)
if (!built) docker(['build', '-t', image, root], 3600, { stdio: ['ignore', 2, 2] });

// (every file but node_modules, against the files git tracks among those
// .dockerignore lists, so an untracked file in a listed folder fails)
const listed = readFileSync(join(root, '.dockerignore'), 'utf8').split('\n')
  .filter((line) => line.startsWith('!')).map((line) => line.slice(1));
const tracked = spawnSync('git', ['-C', root, 'ls-files', '--', ...listed], { encoding: 'utf8' }).stdout.trim().split('\n');
const held = docker(['run', '--rm', '--network', 'none', '-w', '/opt/tex8web', image, 'find', '.', '-path', './node_modules', '-prune', '-o', '-type', 'f', '-printf', '%P\\n'], 60)
  .trim().split('\n');
const extra = held.filter((name) => !tracked.includes(name));
const missing = tracked.filter((name) => !held.includes(name));
check(!extra.length && !missing.length && held.length > 0,
  `the image's files differ from git's: extra ${extra.join(' ') || 'none'}, missing ${missing.join(' ') || 'none'}`);

// (the real path, as Docker Desktop shares /private/var, not /var)
const dir = mkdtempSync(join(realpathSync(tmpdir()), 'tex8web-image-'));
try {
  cpSync(join(root, 'test/fixtures/test-photo.tex'), join(dir, 'main.tex'));
  cpSync(join(root, 'test/fixtures/test-photo.jpg'), join(dir, 'test-photo.jpg'));
  cpSync(join(root, 'test/fixtures/test-photo.bib'), join(dir, 'test-photo.bib'));
  const { uid, gid } = userInfo();
  // (named, as a docker run killed at its deadline leaves its container)
  const name = `tex8web-image-test-${process.pid}`;
  try {
    docker(['run', '--rm', '--name', name, '--network', 'none', '--user', `${uid}:${gid}`, '-v', `${dir}:/doc`, image,
      'sh', '-c', 'latexmk -pdf -outdir=build/pdf main.tex && tex8web -p build/pdf/main.pdf main.tex'], 600,
    { stdio: ['ignore', 'ignore', 2] });
  } catch (error) {
    spawnSync('docker', ['rm', '-f', name], { stdio: 'ignore', timeout: 60_000 });
    throw error;
  }
  const out = join(dir, 'build', 'html', 'main');
  const page = existsSync(join(out, 'index.html')) ? readFileSync(join(out, 'index.html'), 'utf8') : '';
  check(page.includes('<mjx-container'), 'the page has no typeset math');
  check(existsSync(join(out, 'main.pdf')), 'the PDF is not beside the page');
  for (const name of readdirSync(out, { recursive: true })) {
    if (/\.(html|css|js)$/.test(name)) check(!/cdn\.|jsdelivr/.test(readFileSync(join(out, name), 'utf8')), `${name} names a CDN`);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}

for (const failure of failures) console.log(`not ok: ${failure}`);
console.log(failures.length ? `${failures.length} failed` : 'ok: the image builds test-photo.tex offline');
process.exit(failures.length ? 1 : 0);
