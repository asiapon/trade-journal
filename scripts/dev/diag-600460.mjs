/* 一次性诊断：士兰微(600460) 成本价为何是 23.271 而不是买入价 23.44
   拉远端 trades → 本地重放持仓引擎 → 打印账本明细 */
import { readFileSync } from 'node:fs';

const env = readFileSync('.env.local', 'utf8');
const get = k => (env.match(new RegExp('^' + k + '=(.+)$', 'm')) || [])[1];
const acc = get('CLOUDFLARE_ACCOUNT_ID'), tok = get('CLOUDFLARE_API_TOKEN');
const wr = readFileSync('deploy/cloudflare/wrangler.toml', 'utf8');
const dbid = wr.match(/database_id\s*=\s*"([^"]+)"/)[1];

const q = sql => fetch(`https://api.cloudflare.com/client/v4/accounts/${acc}/d1/database/${dbid}/query`, {
  method: 'POST', headers: { 'Authorization': 'Bearer ' + tok, 'Content-Type': 'application/json' },
  body: JSON.stringify({ sql })
}).then(r => r.json()).then(j => {
  if (!j.success) throw new Error(JSON.stringify(j.errors));
  return j.result[0].results;
});

const trades = (await q("SELECT * FROM trades WHERE stock_code='600460' ORDER BY transaction_time")).map(r => {
  if (typeof r.fee === 'string') { try { r.fee = JSON.parse(r.fee); } catch (_e) { r.fee = null; } }
  return r;
});
console.log(`士兰微 流水 ${trades.length} 笔：`);
for (const t of trades) {
  const fee = t.fee?.total ?? 0;
  console.log(`  ${t.transaction_time} ${t.transaction_type === 'buy' ? '买' : '卖'} ${t.quantity}股 @${t.price} 金额${t.gross_amount} 费用${fee} 净额${t.net_amount ?? (t.gross_amount - fee)}`);
}

const { S } = await import('../../src/core/app-state.js');
const { computeHoldings } = await import('../../src/core/holdings.js');
S.trades = trades; S.positions = []; S.positionsOk = false; S.settings = {};
const hs = computeHoldings();
const h = hs.find(x => x.code === '600460');
if (!h) { console.log('重放后无持仓'); process.exit(0); }
console.log('\n重放结果：');
console.log('  qty =', h.qty);
console.log('  costValue(占用资金/加权基准) =', h.costValue, '→ 加权成本 =', (h.costValue / h.qty).toFixed(4));
console.log('  dilutedValue(账本占用) =', h.dilutedValue, '→ 摊薄成本 =', (h.dilutedValue / h.qty).toFixed(4));
console.log('  realized(累计已实现) =', h.realized);
console.log('  timeline:');
for (const ev of h.timeline || []) {
  console.log('   ', ev.t ? `${ev.t.transaction_time} ${ev.t.transaction_type}` : ev.label, 'qty:', ev.qty, 'realized:', ev.realized ?? '-', '占用后:', ev.occupied ?? '-');
}
