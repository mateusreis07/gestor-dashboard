// Gera dist/agente-glpi.exe: um executável único (Node SEA) com o agente.
// O .exe não contém senha (o painel envia a configuração do GLPI a cada consulta),
// então pode ser publicado num link aberto, como o Release do GitHub.
//
// Uso: npm run build:exe
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const esbuild = require('esbuild');

const dir = __dirname;
const dist = path.join(dir, 'dist');
const exe = path.join(dist, 'agente-glpi.exe');

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist);

const run = async () => {
  console.log('1/4 Empacotando o agente...');
  await esbuild.build({
    entryPoints: [path.join(dir, 'agent.js')],
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    outfile: path.join(dist, 'agent.bundle.js'),
    external: ['pg-native'], // dependência opcional do pg, não usada
    logLevel: 'warning'
  });

  console.log('2/4 Gerando o blob do executável...');
  const seaConfig = path.join(dist, 'sea-config.json');
  fs.writeFileSync(seaConfig, JSON.stringify({
    main: path.join(dist, 'agent.bundle.js'),
    output: path.join(dist, 'sea-prep.blob'),
    disableExperimentalSEAWarning: true
  }));
  execFileSync(process.execPath, ['--experimental-sea-config', seaConfig], { stdio: 'inherit' });

  console.log('3/4 Copiando o Node.js...');
  fs.copyFileSync(process.execPath, exe);

  console.log('4/4 Injetando o agente no executável...');
  const postject = require.resolve('postject/dist/cli.js');
  execFileSync(process.execPath, [postject, exe, 'NODE_SEA_BLOB', path.join(dist, 'sea-prep.blob'),
    '--sentinel-fuse', 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2', '--overwrite'], { stdio: 'inherit' });

  for (const f of ['agent.bundle.js', 'sea-config.json', 'sea-prep.blob']) fs.rmSync(path.join(dist, f));

  const mb = (fs.statSync(exe).size / 1024 / 1024).toFixed(0);
  console.log(`\nPronto: ${exe} (${mb} MB)`);
  console.log('Publique o arquivo no Release do GitHub (veja o README).');
};

run().catch(err => { console.error(err); process.exit(1); });
