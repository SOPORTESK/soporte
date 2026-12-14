const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');
const dotenv = require('dotenv');

dotenv.config({ path: path.join(__dirname, '..', '.env.local') });

const {
  buildRedisPipePayload,
  validateRedisDump,
} = require(path.join(__dirname, '..', 'oracle', 'wa-standby', 'restore-snapshot.cjs'));

const ORACLE_WA_HOST = process.env.ORACLE_WA_HOST || 'ubuntu@161.153.90.169';
const ORACLE_WA_SSH_KEY =
  process.env.ORACLE_WA_SSH_KEY ||
  'C:\\Users\\Taller SK\\Documents\\Archvos César\\Oracle Cloud\\ssh-key-2026-11-16.key';
const ORACLE_STANDBY_DIR = '/home/ubuntu/sekunet-chat/oracle-wa-standby';
const ORACLE_SNAPSHOT_DIR = `${ORACLE_STANDBY_DIR}/snapshot`;

const LOCAL_PG_CONTAINER = 'chatdeatencinsekunet-evolution-postgres-1';
const LOCAL_REDIS_CONTAINER = 'chatdeatencinsekunet-evolution-redis-1';
const LOCAL_EVO_CONTAINER = 'chatdeatencinsekunet-evolution-api-1';
const LOCAL_EVO_URL = 'http://127.0.0.1:28080';
const EVO_KEY = (process.env.EVOLUTION_API_KEY || 'SEKUNET_EVO_KEY_123').trim();
const EVO_INSTANCE = (process.env.EVOLUTION_INSTANCE || 'sekunet').trim();

const REDIS_LUA_EXPORT =
  "local out={}; for _,k in ipairs(redis.call('KEYS','*')) do " +
  "local t=redis.call('TYPE',k)['ok']; " +
  "if t=='hash' then out[k]={t='hash',v=redis.call('HGETALL',k)} " +
  "elseif t=='string' then out[k]={t='string',v=redis.call('GET',k)} end " +
  "end; return cjson.encode(out)";

function runLocalDocker(args, inputBuf) {
  return execFileSync('docker', args, {
    input: inputBuf,
    maxBuffer: 48 * 1024 * 1024,
    windowsHide: true,
    stdio: [inputBuf !== undefined ? 'pipe' : 'ignore', 'pipe', 'pipe'],
  });
}

function isLocalEvoRunning() {
  try {
    return runLocalDocker(['inspect', '-f', '{{.State.Running}}', LOCAL_EVO_CONTAINER]).toString('utf8').trim() === 'true';
  } catch {
    return false;
  }
}

function stopLocalEvoContainer() {
  if (!isLocalEvoRunning()) return;
  runLocalDocker(['stop', LOCAL_EVO_CONTAINER]);
}

function ensureLocalEvoRunning() {
  if (isLocalEvoRunning()) return;
  runLocalDocker(['start', LOCAL_EVO_CONTAINER]);
}

async function isLocalEvoOpen() {
  try {
    const res = await fetch(`${LOCAL_EVO_URL}/instance/connectionState/${encodeURIComponent(EVO_INSTANCE)}`, {
      headers: { apikey: EVO_KEY },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return false;
    const data = await res.json().catch(() => null);
    return String(data?.instance?.state || '').toLowerCase() === 'open';
  } catch {
    return false;
  }
}

function runSsh(remoteCmd, timeoutMs = 20000) {
  return execFileSync(
    'ssh',
    [
      '-i', ORACLE_WA_SSH_KEY,
      '-o', 'BatchMode=yes',
      '-o', 'ConnectTimeout=8',
      '-o', 'StrictHostKeyChecking=accept-new',
      ORACLE_WA_HOST,
      remoteCmd,
    ],
    { encoding: 'utf8', timeout: timeoutMs, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
  ).trim();
}

function runScp(args, timeoutMs = 25000) {
  return execFileSync(
    'scp',
    [
      '-i', ORACLE_WA_SSH_KEY,
      '-o', 'BatchMode=yes',
      '-o', 'ConnectTimeout=8',
      '-o', 'StrictHostKeyChecking=accept-new',
      ...args,
    ],
    { encoding: 'utf8', timeout: timeoutMs, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
  );
}

async function pushSessionToOracle() {
  try {
    if (!fs.existsSync(ORACLE_WA_SSH_KEY)) {
      return { ok: false, error: `Falta llave SSH en ${ORACLE_WA_SSH_KEY}` };
    }
    const open = await isLocalEvoOpen();
    if (!open) {
      return { ok: false, skipped: true, reason: 'local_evo_not_open' };
    }

    const tmpDir = path.join(os.tmpdir(), 'sekunet-wa-sync-push');
    fs.mkdirSync(tmpDir, { recursive: true });

    const sqlBuf = runLocalDocker([
      'exec', LOCAL_PG_CONTAINER,
      'pg_dump', '-U', 'evolution', '-d', 'evolution',
      '--clean', '--if-exists',
      '--exclude-table-data', 'public."Message"',
      '--exclude-table-data', 'public."MessageUpdate"',
      '--exclude-table-data', 'public."Contact"',
      '--exclude-table-data', 'public."IsOnWhatsapp"',
      '--exclude-table-data', 'public."Chat"',
    ]);

    const rawRedis = runLocalDocker([
      'exec', LOCAL_REDIS_CONTAINER,
      'redis-cli', '-n', '1', '--raw', 'EVAL', REDIS_LUA_EXPORT, '0',
    ]).toString('utf8').trim();

    const parsed = JSON.parse(rawRedis || '{}');
    const stats = validateRedisDump(parsed);

    const pgGzPath = path.join(tmpDir, 'pg.sql.gz');
    const redisGzPath = path.join(tmpDir, 'redis-db1.json.gz');
    const metaPath = path.join(tmpDir, 'meta.json');

    fs.writeFileSync(pgGzPath, zlib.gzipSync(sqlBuf));
    fs.writeFileSync(redisGzPath, zlib.gzipSync(Buffer.from(rawRedis, 'utf8')));
    fs.writeFileSync(
      metaPath,
      JSON.stringify(
        {
          exportedAt: new Date().toISOString(),
          source: os.hostname(),
          pgBytes: sqlBuf.length,
          redisJsonBytes: Buffer.byteLength(rawRedis, 'utf8'),
          ...stats,
        },
        null,
        2
      )
    );

    runSsh(`mkdir -p ${ORACLE_SNAPSHOT_DIR}`);
    runScp([pgGzPath, redisGzPath, metaPath, `${ORACLE_WA_HOST}:${ORACLE_SNAPSHOT_DIR}/`]);

    const importOut = runSsh(
      `node ${ORACLE_STANDBY_DIR}/restore-snapshot.cjs import ${ORACLE_SNAPSHOT_DIR}`
    );
    const parsedOut = JSON.parse(importOut.split(/\r?\n/).pop() || '{}');
    return {
      ok: Boolean(parsedOut.ok),
      keyCount: parsedOut.keyCount || stats.instanceKeys,
      hashFields: parsedOut.hashFields || stats.maxFields,
      reason: parsedOut.reason,
    };
  } catch (err) {
    return { ok: false, error: err?.stderr?.toString?.() || err?.message || String(err) };
  }
}

async function pullSessionFromOracle() {
  try {
    if (!fs.existsSync(ORACLE_WA_SSH_KEY)) {
      return { ok: false, error: `Falta llave SSH en ${ORACLE_WA_SSH_KEY}` };
    }

    runSsh(
      `sudo docker stop sekunet-evolution-api >/dev/null 2>&1 || true; ` +
      `node ${ORACLE_STANDBY_DIR}/restore-snapshot.cjs export ${ORACLE_SNAPSHOT_DIR}`,
      30000
    );

    const tmpDir = path.join(os.tmpdir(), 'sekunet-wa-sync-pull');
    fs.mkdirSync(tmpDir, { recursive: true });

    runScp([
      `${ORACLE_WA_HOST}:${ORACLE_SNAPSHOT_DIR}/redis-db1.json.gz`,
      `${ORACLE_WA_HOST}:${ORACLE_SNAPSHOT_DIR}/pg.sql.gz`,
      tmpDir,
    ]);

    const redisPath = path.join(tmpDir, 'redis-db1.json.gz');
    const pgPath = path.join(tmpDir, 'pg.sql.gz');
    const dumpObj = JSON.parse(zlib.gunzipSync(fs.readFileSync(redisPath)).toString('utf8'));
    validateRedisDump(dumpObj);

    stopLocalEvoContainer();

    const sqlBuf = zlib.gunzipSync(fs.readFileSync(pgPath));
    runLocalDocker(['exec', '-i', LOCAL_PG_CONTAINER, 'psql', '-U', 'evolution', '-d', 'evolution', '-q'], sqlBuf);
    runLocalDocker(
      ['exec', '-i', LOCAL_PG_CONTAINER, 'psql', '-U', 'evolution', '-d', 'evolution', '-q'],
      Buffer.from(`UPDATE "Webhook" SET url = 'http://host.docker.internal:28082/webhook', enabled = true, "updatedAt" = NOW();\n`, 'utf8')
    );

    const { payload, keyCount, hashFields } = buildRedisPipePayload(dumpObj);
    const pipeOut = runLocalDocker(['exec', '-i', LOCAL_REDIS_CONTAINER, 'redis-cli', '-n', '1', '--pipe'], payload).toString('utf8');
    const errMatch = pipeOut.match(/errors:\s*(\d+)/i);
    if (errMatch && Number(errMatch[1]) > 0) {
      throw new Error(`Redis local pipe reportó errores: ${pipeOut.trim()}`);
    }

    return { ok: true, keyCount, hashFields };
  } catch (err) {
    return { ok: false, error: err?.stderr?.toString?.() || err?.message || String(err) };
  }
}

if (require.main === module) {
  const cmd = process.argv[2];
  (async () => {
    let result;
    if (cmd === 'push') {
      result = await pushSessionToOracle();
    } else if (cmd === 'pull') {
      result = await pullSessionFromOracle();
    } else {
      console.error('Uso: node scripts/wa-session-sync.cjs <push|pull>');
      process.exit(1);
    }
    console.log(JSON.stringify(result));
    process.exit(result.ok ? 0 : 1);
  })();
}

module.exports = {
  pushSessionToOracle,
  pullSessionFromOracle,
  isLocalEvoRunning,
  stopLocalEvoContainer,
  ensureLocalEvoRunning,
  isLocalEvoOpen,
};
