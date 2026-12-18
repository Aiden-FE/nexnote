/* eslint-disable no-console */
import { relevance, minimumRelevance } from '../packages/main/src/semantic/quality.ts';
import { loadModel } from '../packages/main/src/semantic/model.ts';
import Database from 'better-sqlite3';
import { load } from 'sqlite-vec';
const encode = await loadModel('tmp/e5');
const examples = [
  [
    '差旅报销流程，出差后将车票和住宿发票交给财务审批。',
    '如何申请差旅费',
    'How to claim travel expenses',
    '员工垫付的钱怎样退回',
  ],
  ['车辆维护指南，定期更换机油和检查轮胎。', '汽车保养', 'car maintenance', '轿车养护'],
  [
    '数据库灾难恢复，每天做全量备份并验证还原脚本。',
    '数据丢失后如何找回',
    'Disaster recovery',
    '误删表如何找回',
  ],
  ['缓存淘汰策略，优先移除最近最少使用的键。', '内存缓存如何清理', 'Cache eviction', 'LRU 算法'],
  [
    '用户登录安全，密码之外还需要一次性动态验证码。',
    '如何开启二次验证',
    'Two factor authentication',
    '双重身份认证',
  ],
  ['睡眠质量改善，入睡前减少咖啡因和屏幕刺激。', '失眠怎么办', 'Better sleep', '晚上总是醒来'],
  [
    '面试评估标准，招聘时重点关注求职者的沟通与协作能力。',
    '候选人如何打分',
    'Interview assessment',
    '应聘者考核',
  ],
  [
    'Optimistic concurrency control detects conflicting updates with version checks.',
    '乐观并发控制',
    '并发写入冲突',
    '多人同时修改如何避免覆盖',
  ],
  [
    'Git 分支合并前，先拉取远程变更，处理冲突后提交。',
    '如何解决 Git 合并冲突',
    'Merging branches',
    '代码整合步骤',
  ],
  [
    '育儿假申请，需要向人事部门提供出生证明。',
    '怎样请陪产假',
    'Parental leave',
    '新生儿家长休息制度',
  ],
  [
    '服务故障告警，响应超时时通知当日值班人员。',
    '线上故障通知',
    'Incident alerting',
    '宕机了怎么叫醒运维',
  ],
  ['家庭预算规划，每月记录固定支出与储蓄目标。', '每个月如何存钱', 'Family budget', '个人理财方法'],
];
const irrelevant = [
  '黑洞的事件视界',
  '如何做番茄炒蛋',
  '莫扎特的歌剧',
  '海洋酸化',
  '埃及金字塔',
  '香水配方',
  '二次方程求根',
  '蝴蝶的生命周期',
  '火星地质',
  '古诗词赏析',
  'quantum mechanics',
  'making pancakes',
  'the history of jazz',
  'tropical rainforest',
  'Saturn rings',
  'chess openings',
  'whale migration',
  'ocean acidification',
  'Renaissance sculpture',
  'moon landing',
];
const docs = await encode(
  examples.map((r) => r[0]),
  false,
);
const threshold = Number(process.argv[2] ?? minimumRelevance);
for (let group = 1; group <= 4; group++) {
  const queries = group === 4 ? irrelevant : examples.map((r) => r[group]);
  let hits = 0;
  for (const [i, q] of queries.entries()) {
    const [v] = await encode([q], true);
    const ranked = docs
      .map((doc, n) => ({
        n,
        sim: relevance(
          q,
          examples[n][0],
          v.reduce((s, x, j) => s + x * doc[j], 0),
        ),
      }))
      .sort((a, b) => b.sim - a.sim);
    const top = ranked.slice(0, 5).filter((r) => r.sim >= threshold);
    const ok = group === 4 ? !top.length : top.some((r) => r.n === i);
    hits += Number(ok);
    console.log(
      ok ? 'ok' : 'miss',
      q,
      ranked[0].sim.toFixed(4),
      group === 4 ? '' : ranked.find((r) => r.n === i).sim.toFixed(4),
    );
  }
  console.log('group', group, hits, '/', queries.length);
}
const db = new Database(':memory:');
load(db);
db.exec('CREATE TABLE vectors(hash TEXT PRIMARY KEY, v BLOB NOT NULL)');
const insert = db.prepare('INSERT INTO vectors VALUES(?,?)');
db.transaction(() => {
  for (let i = 0; i < 100000; i++)
    insert.run(String(i), Buffer.from(Float32Array.from(docs[i % docs.length]).buffer));
})();
const query = db.prepare(
  'SELECT hash, 1-vec_distance_cosine(v,?) AS sim FROM vectors WHERE length(v)=? ORDER BY sim DESC LIMIT ?',
);
const times = [];
for (let i = 0; i < 40; i++) {
  const start = performance.now();
  const [v] = await encode([examples[i % examples.length][1]], true);
  query.all(Buffer.from(Float32Array.from(v).buffer), v.length * 4, 64);
  times.push(performance.now() - start);
}
console.log('100k P95 ms', times.sort((a, b) => a - b)[37]);
db.close();
