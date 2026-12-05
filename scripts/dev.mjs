import { spawn } from 'node:child_process';

const procs = [
  { name: 'api', cmd: 'npm', args: ['run', 'dev:api'], color: '\x1b[36m' },
  { name: 'web', cmd: 'npm', args: ['run', 'dev:web'], color: '\x1b[35m' },
];

const children = procs.map(({ name, cmd, args, color }) => {
  const child = spawn(cmd, args, {
    shell: true,
    stdio: ['inherit', 'pipe', 'pipe'],
    env: process.env,
  });
  const prefix = `${color}[${name}]\x1b[0m `;
  child.stdout.on('data', (d) => process.stdout.write(d.toString().replace(/^/gm, prefix)));
  child.stderr.on('data', (d) => process.stderr.write(d.toString().replace(/^/gm, prefix)));
  child.on('exit', (code) => {
    console.log(`${prefix}exited with code ${code}`);
  });
  return child;
});

function shutdown() {
  for (const c of children) {
    try {
      c.kill('SIGTERM');
    } catch {}
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
