#!/usr/bin/env node
/* ============================================================
   scripts/dev/gen-etf-dict.mjs —— 生成 public/etf-dict.json（场内基金名录）
   ------------------------------------------------------------
   为什么用「枚举探测」而不是东财列表接口：
   东财 push2 clist 从本机/部分网络不通，而腾讯行情 qt.gtimg.cn
   与主应用同源、长期稳定。ETF 代码段固定且不与股票重叠：
     沪市：501xxx/502xxx LOF、510000-518999 ETF（含货基/黄金/跨境）、
           560000-569999 ETF、588000-588999 科创ETF
     深市：159xxx ETF、160000-169999 LOF
   对候选段按 80 只/批打腾讯行情，能返回 87 字段完整报价的即在市。
   未上市的候选号段返回空/残缺 → 自然过滤。

   用法：node scripts/dev/gen-etf-dict.mjs
   跑完后：node scripts/cli.mjs dev check   # 构建把新文件带进 dist/
   ============================================================ */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = path.join(ROOT, 'public', 'etf-dict.json');
const MIN_FUNDS = 500;   // 低于此值视为接口异常，拒绝写入

const BATCH = 80, CONC = 6, GAP = 60;
const RANGES = [
  ['sh', 501000, 502999], ['sh', 510000, 518999], ['sh', 560000, 569999],
  ['sh', 588000, 588999], ['sz', 159000, 159999], ['sz', 160000, 169999],
];

function todayStr() {
  const d = new Date(), p = n => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

const candidates = [];
for (const [mkt, lo, hi] of RANGES) {
  for (let c = lo; c <= hi; c++) candidates.push(mkt + String(c));
}
console.log(`候选号段 ${candidates.length} 个，${Math.ceil(candidates.length / BATCH)} 批 × ${BATCH} 只…`);

const t0 = Date.now();
const found = new Map();          // code -> name
let idx = 0, batches = 0, emptyBatches = 0;

async function probeBatch(list) {
  const url = 'https://qt.gtimg.cn/q=' + list.join(',');
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  const text = new TextDecoder('gbk').decode(await res.arrayBuffer());
  let got = 0;
  for (const m of text.matchAll(/v_[a-z]{2}(\d{6})="([^"]*)"/g)) {
    const p = m[2].split('~');
    if (p.length < 40 || !p[1]) continue;
    found.set(m[1], p[1]);
    got++;
  }
  batches++;
  if (!got) emptyBatches++;
  return got;
}

const worker = async () => {
  for (;;) {
    const i = idx;
    if (i * BATCH >= candidates.length) return;
    idx++;
    const slice = candidates.slice(i * BATCH, (i + 1) * BATCH);
    try { await probeBatch(slice); } catch (e) { emptyBatches++; }
    if (batches % 20 === 0) process.stdout.write(`\r进度 ${batches}/${Math.ceil(candidates.length / BATCH)} · 命中 ${found.size}`);
    await new Promise(r => setTimeout(r, GAP));
  }
};
await Promise.all(Array.from({ length: CONC }, worker));
process.stdout.write('\r'.padEnd(60) + '\r');

if (found.size < MIN_FUNDS) {
  console.error(`✗ 只探测到 ${found.size} 只（阈值 ${MIN_FUNDS}），疑似接口异常，未写入。`);
  process.exit(1);
}

const d = Array.from(found.entries()).sort((a, b) => (a[0] < b[0] ? -1 : 1))
  .map(([code, name]) => [code, name, '']);
const out = { v: todayStr(), n: d.length, d };
fs.writeFileSync(OUT, JSON.stringify(out), 'utf8');
const sec = ((Date.now() - t0) / 1000).toFixed(1);
console.log(`✓ 写入 public/etf-dict.json：${d.length} 只在市场内基金（${batches} 批 · 空批 ${emptyBatches} · ${sec}s）`);
console.log('  样例：' + d.slice(0, 3).map(r => r[0] + ' ' + r[1]).join(' / '));
