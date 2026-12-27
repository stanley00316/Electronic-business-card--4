// 私人名片回傳的本機資料庫測試：自己建立一個用完即丟的 PostgreSQL，跑完自動刪除。
// 永遠不連既有或正式資料庫；所有資料都是假的，而且整段在同一個交易內最後回復。
// 執行方式：npm run test:card-returns:db（需要本機安裝 PostgreSQL，可用 PG_BIN 指定工具資料夾）。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
let configuredBin = process.env.PG_BIN;
if (!configuredBin) {
  try { configuredBin = execFileSync('pg_config', ['--bindir'], { encoding: 'utf8' }).trim(); } catch {}
}
const pgBin = [configuredBin, '/opt/homebrew/opt/postgresql@17/bin', '/usr/lib/postgresql/17/bin']
  .find(path => path && existsSync(join(path, 'initdb')));
assert.ok(pgBin, '此測試需要 PostgreSQL；可用 PG_BIN 指定工具資料夾。');

const migration = read('supabase/migrations/20261227120000_card_returns.sql');

// 完全不開網路連接埠：只用一個「只有自己能進」（權限 0700）的短路徑私人資料夾當連線入口。
// 路徑要短，因為系統對連線入口檔名長度有上限。連接埠號碼只用來命名入口檔，不會對外開放。
const port = 5432;
const socketDir = mkdtempSync('/tmp/crdb-');
chmodSync(socketDir, 0o700);
const scratch = mkdtempSync(join(tmpdir(), 'card-returns-db-'));
const data = join(scratch, 'data');
const run = (command, args, input) => execFileSync(join(pgBin, command), args, {
  encoding: 'utf8', input, timeout: 60000, stdio: ['pipe', 'pipe', 'pipe']
});
let started = false;
try {
  // 網路連線一律拒絕（--auth-host=reject），只有私人資料夾裡的本機連線可進。
  run('initdb', ['-D', data, '-U', 'card_returns_test_owner', '--auth-host=reject', '--auth-local=trust',
    '-E', 'UTF8', '--no-locale']);
  run('pg_ctl', ['-D', data, '-l', join(scratch, 'postgres.log'), '-o',
    `-c listen_addresses='' -p ${port} -c unix_socket_directories='${socketDir}'`, '-w', 'start']);
  started = true;
  // 交易前：只建假環境；交易中：套用 migration 並逐項檢查；交易後：回復，資料庫恢復空白。
  const sql = ['begin;', read('tests/sql/card-returns-fixture.sql'), migration,
    read('tests/sql/card-returns-assertions.sql'), 'rollback;',
    // 交易回復後再確認資料表確實不存在，證明測試沒有留下任何東西。
    "select case when to_regclass('public.card_returns') is null then 'CLEAN_AFTER_ROLLBACK' else 'LEFTOVER' end;"
  ].join('\n');
  const output = run('psql', ['-X', '-h', socketDir, '-p', String(port), '-U',
    'card_returns_test_owner', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'], sql);
  assert.match(output, /CARD_RETURNS_ASSERTIONS_PASSED/);
  assert.match(output, /ROLLBACK/);
  assert.match(output, /CLEAN_AFTER_ROLLBACK/);
  console.log('PASS：獨立 PostgreSQL 的私人名片回傳權限、錯人、重送、限頻與收件匣情境全部通過；測試資料已清除。');
} catch (error) {
  if (error.stderr) console.error(error.stderr.toString());
  throw error;
} finally {
  if (started) run('pg_ctl', ['-D', data, '-m', 'immediate', '-w', 'stop']);
  rmSync(scratch, { recursive: true, force: true });
  rmSync(socketDir, { recursive: true, force: true });
}
