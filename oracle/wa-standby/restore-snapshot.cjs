const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');

const PG_CONTAINER = process.env.ORACLE_PG_CONTAINER || 'sekunet-evolution-postgres';
const REDIS_CONTAINER = process.env.ORACLE_REDIS_CONTAINER || 'sekunet-evolution-redis';
const EVO_CONTAINER = process.env.ORACLE_EVO_CONTAINER || 'sekunet-evolution-api';
const WEBHOOK_URL = process.env.ORACLE_WEBHOOK_URL || 'http://host.docker.internal:28082/webhook';

const REDIS_LUA_EXPORT =
  "local out={}; for _,k in ipairs(redis.call('KEYS','*')) do " +
  "local t=redis.call('TYPE',k)['ok']; " +
  "if t=='hash' then out[k]={t='hash',v=redis.call('HGETALL',k)} " +
  "elseif t=='string' then out[k]={t='string',v=redis.call('GET',k)} end " +
  "end; return cjson.encode(out)";

function runDocker(args, inputBuf) {
  const useSudo = process.platform !== 'win32' && typeof process.getuid === 'function' && process.getuid() !== 0;
  const cmd = useSudo ? 'sudo' : 'docker';
  const finalArgs = useSudo ? ['docker', ...args] : args;
  return execFileSync(cmd, finalArgs, {
    input: inputBuf,
    maxBuffer: 48 * 1024 * 1024,
    windowsHide: true,
    stdio: [inputBuf !== undefined ? 'pipe' : 'ignore', 'pipe', 'pipe'],
  });
}

function buildRespCommand(parts) {
  const chunks = [Buffer.from(`*${parts.length}\r\n`, 'utf8')];
  for (const part of parts) {
    const buf = Buffer.isBuffer(part) ? part : Buffer.from(String(part), 'utf8');
    chunks.push(Buffer.from(`$${buf.length}\r\n`, 'utf8'));
    chunks.push(buf);
    chunks.push(Buffer.from('\r\n', 'utf8'));
  }
  return Buffer.concat(chunks);
}

function buildRedisPipePayload(dumpObj) {
  const cmds = [buildRespCommand(['FLUSHDB'])];
  let keyCount = 0;
  let hashFields = 0;

  for (const [key, entry] of Object.entries(dumpObj || {})) {
    if (!entry || typeof entry !== 'object') continue;
    if (entry.t === 'hash' && Array.isArray(entry.v) && entry.v.length >= 2) {
      keyCount++;
      for (let i = 0; i < entry.v.length; i += 100) {
        const slice = entry.v.slice(i, i + 100);
        if (slice.length % 2 === 1) slice.pop();
        if (slice.length === 0) continue;
        cmds.push(buildRespCommand(['HSET', key, ...slice]));
        hashFields += slice.length / 2;
      }
    } else if (entry.t === 'string' && entry.v !== undefined && entry.v !== null) {
      keyCount++;
      cmds.push(buildRespCommand(['SET', key, String(entry.v)]));
    }
  }

  return { payload: Buffer.concat(cmds), keyCount, hashFields };
}

function validateRedisDump(dumpObj) {
  if (!dumpObj || typeof dumpObj !== 'object' || Array.isArray(dumpObj)) {
    throw new Error('Snapshot Redis DB 1 inválido o vacío');
  }
  const instanceKeys = Object.keys(dumpObj).filter((k) => k.startsWith('evolution_exchange:instance:'));
  let maxFields = 0;
  for (const k of instanceKeys) {
    const entry = dumpObj[k];
    if (entry && entry.t === 'hash' && Array.isArray(entry.v)) {
      const fields = Math.floor(entry.v.length / 2);
      if (fields > maxFields) maxFields = fields;
    }
  }
  if (instanceKeys.length === 0 || maxFields < 10) {
    throw new Error(`Snapshot Redis incompleto: instances=${instanceKeys.length}, maxFields=${maxFields}`);
  }
  return { instanceKeys: instanceKeys.length, maxFields };
}

function exportSnapshot(dir) {
  fs.mkdirSync(dir, { recursive: true });

  const sqlBuf = runDocker([
    'exec', PG_CONTAINER,
    'pg_dump', '-U', 'evolution', '-d', 'evolution',
    '--clean', '--if-exists',
    '--exclude-table-data', 'public."Message"',
    '--exclude-table-data', 'public."MessageUpdate"',
    '--exclude-table-data', 'public."Contact"',
    '--exclude-table-data', 'public."IsOnWhatsapp"',
    '--exclude-table-data', 'public."Chat"',
  ]);

  const rawRedis = runDocker([
    'exec', REDIS_CONTAINER,
    'redis-cli', '-n', '1', '--raw', 'EVAL', REDIS_LUA_EXPORT, '0',
  ]).toString('utf8').trim();

  const parsed = JSON.parse(rawRedis || '{}');
  const stats = validateRedisDump(parsed);

  fs.writeFileSync(path.join(dir, 'pg.sql.gz'), zlib.gzipSync(sqlBuf));
  fs.writeFileSync(path.join(dir, 'redis-db1.json.gz'), zlib.gzipSync(Buffer.from(rawRedis, 'utf8')));

  const meta = {
    exportedAt: new Date().toISOString(),
    pgBytes: sqlBuf.length,
    redisJsonBytes: Buffer.byteLength(rawRedis, 'utf8'),
    ...stats,
  };
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2));
  return { ok: true, ...meta };
}

function importSnapshot(dir, force = false) {
  if (!force) {
    try {
      const running = runDocker(['inspect', '-f', '{{.State.Running}}', EVO_CONTAINER]).toString('utf8').trim();
      if (running === 'true') {
        return { ok: false, reason: 'oracle_evo_running' };
      }
    } catch {}
  }

  const pgPath = path.join(dir, 'pg.sql.gz');
  const redisPath = path.join(dir, 'redis-db1.json.gz');
  if (!fs.existsSync(pgPath) || !fs.existsSync(redisPath)) {
    throw new Error(`Faltan archivos de snapshot en ${dir}`);
  }

  const dumpObj = JSON.parse(zlib.gunzipSync(fs.readFileSync(redisPath)).toString('utf8'));
  validateRedisDump(dumpObj);

  const sqlBuf = zlib.gunzipSync(fs.readFileSync(pgPath));
  runDocker(['exec', '-i', PG_CONTAINER, 'psql', '-U', 'evolution', '-d', 'evolution', '-q'], sqlBuf);

  const safeUrl = WEBHOOK_URL.replace(/'/g, "''");
  const updateSql = Buffer.from(
    `UPDATE "Webhook" SET url = '${safeUrl}', enabled = true, "updatedAt" = NOW();\n`,
    'utf8'
  );
  runDocker(['exec', '-i', PG_CONTAINER, 'psql', '-U', 'evolution', '-d', 'evolution', '-q'], updateSql);

  const { payload, keyCount, hashFields } = buildRedisPipePayload(dumpObj);
  const pipeOut = runDocker(['exec', '-i', REDIS_CONTAINER, 'redis-cli', '-n', '1', '--pipe'], payload).toString('utf8');
  const errMatch = pipeOut.match(/errors:\s*(\d+)/i);
  if (errMatch && Number(errMatch[1]) > 0) {
    throw new Error(`Redis pipe reportó errores: ${pipeOut.trim()}`);
  }

  return { ok: true, keyCount, hashFields };
}

if (require.main === module) {
  const mode = process.argv[2];
  const dir = process.argv[3] || path.join(__dirname, 'snapshot');
  const force = process.argv.includes('--force');

  try {
    let result;
    if (mode === 'export') {
      result = exportSnapshot(dir);
    } else if (mode === 'import') {
      result = importSnapshot(dir, force);
    } else {
      console.error('Uso: node restore-snapshot.cjs <export|import> [dir] [--force]');
      process.exit(1);
    }
    console.log(JSON.stringify(result));
    if (!result.ok) process.exit(2);
  } catch (err) {
    console.error(JSON.stringify({ ok: false, error: err?.message || String(err) }));
    process.exit(1);
  }
}

module.exports = {
  buildRespCommand,
  buildRedisPipePayload,
  validateRedisDump,
  exportSnapshot,
  importSnapshot,
};
