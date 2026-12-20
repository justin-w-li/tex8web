// The check of the writers' image, the last stage of the Dockerfile: it
// builds the image from this checkout, and in it, with the network off and
// as the current user, builds examples/basic's PDF and page in a scratch
// directory, as DOCUMENTATION.md, "Building with Docker", says. Needs
// Docker, so it is not part of npm test; CI runs it on x86_64 and arm64
// when the image's files change (.github/workflows/image.yml).
//   node test/image.mjs
// It passes when the image holds only the files .dockerignore lists and
// node_modules, the page has its math typeset and the PDF beside it, and
// no file of the page names a CDN. Each docker call has a deadline.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

const image = 'tex8web-image-test';
const failures = [];
const check = (ok, message) => { if (!ok) failures.push(message); };

function docker(args, seconds, options = {}) {
  const result = spawnSync('docker', args, { encoding: 'utf8', timeout: seconds * 1000, killSignal: 'SIGKILL', ...options });
  if (result.error || result.status !== 0) {
    console.error(result.error?.code === 'ETIMEDOUT' ? `docker ${args[0]} did not end in ${seconds} s`
      : `docker ${args[0]} failed: ${result.error?.message ?? result.stderr ?? ''}`);
    process.exit(1);
  }
  return result.stdout;
}

// (the first build pulls TeX Live's image, of several GB)
docker(['build', '-t', image, root], 3600, { stdio: ['ignore', 2, 2] });

const allowed = readFileSync(join(root, '.dockerignore'), 'utf8').split('\n')
  .filter((line) => line.startsWith('!')).map((line) => line.slice(1));
const held = docker(['run', '--rm', '--network', 'none', image, 'ls', '-A', '/opt/tex8web'], 60).trim().split('\n');
check(JSON.stringify(held.sort()) === JSON.stringify([...allowed, 'node_modules'].sort()),
  `the image holds ${held.join(' ')}`);

// (the real path, as Docker Desktop shares /private/var, not /var)
const dir = mkdtempSync(join(realpathSync(tmpdir()), 'tex8web-image-'));
try {
  for (const name of ['main.tex', 'frog.jpg', 'sample.bib']) cpSync(join(root, 'examples', 'basic', name), join(dir, name));
  const { uid, gid } = userInfo();
  docker(['run', '--rm', '--network', 'none', '--user', `${uid}:${gid}`, '-v', `${dir}:/doc`, image,
    'sh', '-c', 'latexmk -pdf -outdir=build/pdf main.tex && tex8web -p build/pdf/main.pdf main.tex'], 600,
  { stdio: ['ignore', 'ignore', 2] });
  const out = join(dir, 'build', 'html');
  const page = existsSync(join(out, 'main.html')) ? readFileSync(join(out, 'main.html'), 'utf8') : '';
  check(page.includes('<mjx-container'), 'the page has no typeset math');
  check(existsSync(join(out, 'main.pdf')), 'the PDF is not beside the page');
  for (const name of readdirSync(out, { recursive: true })) {
    if (/\.(html|css|js)$/.test(name)) check(!/cdn\.|jsdelivr/.test(readFileSync(join(out, name), 'utf8')), `${name} names a CDN`);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}

for (const failure of failures) console.log(`not ok: ${failure}`);
console.log(failures.length ? `${failures.length} failed` : 'ok: the image builds examples/basic offline');
process.exit(failures.length ? 1 : 0);
