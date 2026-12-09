/* 一次性校准：按流水重放结果刷新远端 D1 positions 表（先备份再写）
   用法：node scripts/dev/recalibrate-positions.mjs [--dry] */
import { readFileSync, writeFileSync } from 'node:fs';

const env = readFileSync('.env.local', 'utf8');
const get = k => (env.match(new RegExp('^' + k + '=(.+)$', 'm')) || [])[1];
const acc = get('CLOUDFLARE_ACCOUNT_ID'), tok = get('CLOUDFLARE_API_TOKEN');
const wr = readFileSync('deploy/cloudflare/wrangler.toml', 'utf8');
const dbid = wr.match(/database_id\s*=\s*"([^"]+)"/)[1];
const dry = process.argv.includes('--dry');

const q = sql => fetch(`https://api.cloudflare.com/client/v4/accounts/${acc}/d1/database/${dbid}/query`, {
  method: 'POST', headers: { 'Authorization': 'Bearer ' + tok, 'Content-Type': 'application/json' },
  body: JSON.stringify({ sql })
}).then(r => r.json()).then(j => {
  if (!j.success) throw new Error(JSON.stringify(j.errors));
  return j.result[0].results;
});

/* ---- 本地重放（与 src/core/holdings.js 同一套算法，直接 import） ---- */
const { S } = await import('../../src/core/app-state.js');
const { computePositions, positionRowOf, positionNeedsUpdate } = await import('../../src/core/holdings.js');
S.trades = (await q('SELECT * FROM trades ORDER BY transaction_time')).map(r => {
  /* D1 的 fee 列是 JSON 字符串，与 Worker decRow 同样解析 */
  if (typeof r.fee === 'string') { try { r.fee = JSON.parse(r.fee); } catch (_e) { r.fee = null; } }
  return r;
});
S.positions = []; S.positionsOk = false; S.settings = {};
/* 基线来源：远端 positions 的 is_base 行 */
const remote = await q('SELECT * FROM positions ORDER BY stock_code');
writeFileSync('backups/d1-positions-20261209.json', JSON.stringify(remote, null, 1));
console.log(`备份 ${remote.length} 行 → backups/d1-positions-20261209.json`);
S.positions = remote.map(r => ({ ...r })); S.positionsOk = true;
const recs = computePositions().map(positionRowOf);

const byCode = new Map(remote.map(r => [r.stock_code, r]));
let nUpd = 0, nIns = 0, nSame = 0;
for (const rec of recs) {
  const row = byCode.get(rec.stock_code);
  if (!row) {
    console.log(`[INSERT] ${rec.stock_code} ${rec.stock_name} qty=${rec.qty}`);
    if (!dry) {
      const r = await q(`INSERT INTO positions (owner_id, stock_code, stock_name, market, qty, cost_price, cost_value, diluted_cost, realized, realized_op, is_base, base_date, base_qty, base_cost, updated_at)
        SELECT owner_id, '${rec.stock_code}', '${(rec.stock_name || '').replace(/'/g, "''")}', '${rec.market}', ${rec.qty}, ${rec.cost_price}, ${rec.cost_value}, ${rec.diluted_cost}, ${rec.realized}, ${rec.realized_op}, ${rec.is_base}, ${rec.base_date ? `'${rec.base_date}'` : 'NULL'}, ${rec.base_qty}, ${rec.base_cost}, '${new Date().toISOString()}' FROM positions LIMIT 1`);
    }
    nIns++; continue;
  }
  if (positionNeedsUpdate(row, rec)) {
    const diffs = [];
    for (const k of ['qty', 'cost_price', 'cost_value', 'diluted_cost', 'realized', 'realized_op']) {
      const a = row[k] == null ? null : Number(row[k]);
      const b = rec[k] == null ? null : Number(rec[k]);
      if ((a == null ? 2 : 0) !== (b == null ? 2 : 0) || (a != null && Math.abs(a - b) > 1e-8)) diffs.push(`${k}: ${a}→${b}`);
    }
    console.log(`[UPDATE] ${rec.stock_code} ${rec.stock_name}  ${diffs.join('  ')}`);
    if (!dry) {
      await q(`UPDATE positions SET qty=${rec.qty}, cost_price=${rec.cost_price ?? 'NULL'}, cost_value=${rec.cost_value ?? 'NULL'}, diluted_cost=${rec.diluted_cost ?? 'NULL'}, realized=${rec.realized ?? 0}, realized_op=${rec.realized_op ?? 0}, updated_at='${new Date().toISOString()}' WHERE id=${row.id}`);
    }
    nUpd++;
  } else nSame++;
}
console.log(`\n${dry ? '[DRY] ' : ''}完成：${nUpd} 行更新、${nIns} 行插入、${nSame} 行一致`);
