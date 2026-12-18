---
status: accepted
---

# 本地语义索引与受控知识访问

桌面端将纯本机语义计算视为索引维护。该决定细化 ADR-0005，编辑、保存、切库和普通搜索只能默认触发本机计算。任何远端推理都需要明确授权。手机端继续遵循 ADR-0019。

## 数据和执行

构建时通过 pnpm model:prepare 获取固定版本的 multilingual-e5-small 量化 ONNX 与分词器并核验 SHA-256。生产包由 Electron Utility Process 从 resources/e5 加载。仅使用 CPU，查询优先，空闲两分钟卸载，失败后重新启动一次。E5 区分 query 和 passage，按实际 token 数切窗，排除补齐位置后取均值并归一化。

每库 .nexnote/semantic.db 独立保存内容哈希与 Float32 向量，sqlite-vec 做余弦检索。它遵循 ADR-0003 的本地文件规则。当前块位置取自全文索引。重新打开时恢复映射，使用模型、分块版本和编码文本的哈希复用计算结果。失效的后台任务不能写回新库。进度由有效哈希重建。旧 local-hash-384 配置保留作为历史记录，旧向量表不参与召回。

## 授权

外部向量化按设备、知识库、端点和模型单独授权。授权范围包含建库、增量更新与搜索词。变更目标后重新授权。AI 工具访问与此独立，默认关闭，启用后允许已配置的 AI 供应商接收范围内的内容。允许路径留空代表全库，排除规则优先。浏览、读取、关系、标签、语义检索和 Skill 均执行范围限制。显式提交的用户消息、选区和写作目标依旧属于用户输入。历史会话已经发送的内容无法撤回。

## 验证

- pnpm build 会准备模型。使用 Node 22.20 或更高版本执行 node --experimental-strip-types scripts/semantic-benchmark.mjs 评估小样本中英召回、无关查询和 10 万行合成向量的热查询耗时。它是固定校准集，结果不能推断所有知识库的表现。
- pnpm exec vitest run packages/main/tests/semantic.test.ts packages/main/tests/agent-tool-loop.test.ts 覆盖索引复用、授权和真实 SDK 工具续答。
- 发布矩阵调用 node scripts/verify-packaged-semantic.mjs，隔离用户数据，使用打包程序验证本地模型与原生向量扩展协同工作。
