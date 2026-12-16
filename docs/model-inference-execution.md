# ModelInference 接入 Interaction 与 Execution

**实施状态**　Axon5 已完成步骤 A 的执行器接入。Axon5 和 Refine 已提供 Interaction 公共接口。步骤 B 的业务分级仍待评审。遵循[框架职责划分](interaction-execution.md)。现有实现以[内置建模](../src/builtin-models/model-inference.medol)和[运行说明](builtin-contexts/model-inference.md)为准。本文不改变当前导入行为。

## 1. 责任与组合

先用现有业务事实接入生成器公共运行时。**改善一次调用的响应时间无需先改 model-inference.medol。** 只有业务需要区分、授权和追溯不同服务等级时，才扩展推理模型。页面等待偏好、工作项键、线程池和唤醒方式均留在领域模型之外。

| 变更需求 | 修改位置 | 保持不变 |
| --- | --- | --- |
| 工作台希望等待一秒再转订阅 | 工作台代码和生成客户端 | 推理事件、绑定、执行策略 |
| 所有推理工作入队后尽快执行 | 后端生成器的推理适配器和部署配置 | 应用声明、领域模型、CodegenModel |
| 同一模型区分有业务约束的批量与交互申请 | 可选的推理等级、授权与任务快照 | 页面等待方式、Provider 协议 |
| 外部模型从同步改为异步 | 新的推理绑定修订及相应 Provider 支持 | 既有任务快照与页面完成条件 |

### 四个独立维度

| 维度 | 谁决定 | 候选值 | 在哪里保存 |
| --- | --- | --- | --- |
| 调用方要等什么 | 应用的 Interaction 调用 | 受理、等待、观察 | 客户端本次等待上下文 |
| 工作的业务时效等级 | ModelInference 接受申请时解析 | BATCH、INTERACTIVE | 任务事件及其后续尝试 |
| 怎样安排执行 | Execution 策略 | QUEUED、IMMEDIATE | 部署策略和工作项 |
| 模型怎样返回结果 | 推理绑定与 Provider 协议 | 现有 SYNC、ASYNC | 绑定、任务和执行快照 |

建议的初始映射如下。表中等级列按启用业务分级后的情况展示。每一行都复用现有推理任务状态机。

| 业务场景 | 等待策略 | 服务等级 | 调度 | 模型调用 |
| --- | --- | --- | --- | --- |
| 批量分类 | ACKNOWLEDGE | BATCH | QUEUED | SYNC |
| 长时间分析 | SUBSCRIBE | BATCH | QUEUED | ASYNC |
| 单帧分割 | AWAIT_RESULT，超时后 SUBSCRIBE | INTERACTIVE | IMMEDIATE | SYNC |
| 快速受理后远端处理 | AWAIT_RESULT，超时后 SUBSCRIBE | INTERACTIVE | IMMEDIATE | ASYNC |

用户可关闭页面，其他授权用户可继续查看同一个申请。观看方式不改变任务等级。资源紧张时，部署可把即时唤醒调成正常排队，并保留任务原始等级。对有业务硬期限的场景须另建过期规则。

## 2. 分两步接入

### A. 复用现有模型（Axon5 已实现）

- 现有 `import model-inference as Inference deploy Imaging` 足以定位需要生成推理适配器的后端部署。直接 Provider 和可选的 ModelIntegration 目录仍走同一推理任务入口。
- 保留 DefineBinding、CreateInferenceTask、尝试、派发、取消、扫描和完成的命令与事件。生成器在现有工作项写入提交后增加即时唤醒路径，按部署配置决定是否开启。未配置时沿用现有队列轮询。单用途部署可直接把该部署的推理提交调为 IMMEDIATE。
- 业务前端可独立选择 Interaction。示例中的 `MedicalImagingConsole` 等待 `ImagingAnalysis.AnalysisHistory`。内置推理模块不附带页面等待策略，也不读取前端的响应模式。无需更新业务模型即可先验证执行器优化。
- 混合负载若没有可验证的业务来源，按相同默认策略调度。不能从 HTTP 等待时长、是否连接 SSE、操作者身份字符串或浏览器参数推断高优先级。

### B. 可选的业务服务等级

当等级影响业务承诺、准入或审计时，建议增加 `InferenceServiceClass { BATCH INTERACTIVE }` 及其来源链。执行器模式和 HTTP 等待参数不用写入 InferenceTask。

| 元素 | 拟议增量 | 来源及校验 |
| --- | --- | --- |
| DefineBinding → BindingDefined | defaultServiceClass、allowedServiceClasses | 管理员配置，允许集非空且包含默认值。旧请求两者省略时为 BATCH 和仅 BATCH |
| BindingActivated、BindingDisabled、InferenceBindingCatalog | 延续策略快照 | 来自已定义绑定，修改策略需新修订。保持已有活动绑定唯一性 |
| CreateInferenceTask | requestedServiceClass 可选 | 由受信业务入口提出。服务端校验主体、入口与绑定的允许范围，普通客户端不能自行提升优先级 |
| InferenceTaskCreated | serviceClass 必填，新增事件由 portOutput 给出 | 首次受理时用请求值或绑定默认值。未获允许则明确拒绝。与 bindingId、revision、executionMode 和模型版本一起冻结 |
| InferenceAttemptStarted、InferenceRetryStarted | serviceClass | 从已创建任务快照继承，重试沿用，不重新解析目录 |
| DispatchInference → InferenceDispatchQueued | serviceClass | 命令从首次或重试事件映射，排队事件保留等级。校验与当前任务一致，禁止外部覆盖 |
| InferenceTaskList、InferenceTaskDetail、InferenceAttemptHistory | serviceClass | 任务或尝试事件投影，沿用原访问规则 |

**请求去重顺序。** 先按可信调用作用域与 requestId 查已受理任务。相同 operation、输入摘要、兼容的等级请求返回原任务。未指定等级时接受原值，显式等级不同则拒绝冲突。原请求不重新解析最新绑定，不把等级加入唯一键。不同需求通过新 requestId 表达。

**历史兼容。** 旧事件缺字段时通过版本化读取或 upcaster 补 BATCH，旧工作项同样按 BATCH 领取。明确迁移旧的构造器、表单、目录绑定入口和已有手写调用。先部署兼容读端及数据库迁移，再写新字段。缺失值和未知枚举值分开处理。旧项目不能因升级自动进入交互队列。

**启用业务分级后的选择。** 对只有交互分析的环境，可以创建默认 INTERACTIVE 的绑定修订。若批量和交互共用同一活动绑定，允许两个等级，默认 BATCH。业务端口根据可信业务来源显式选取等级。若等级取决于不同入口，必须在申请事件中保留该来源或已批准等级，并通过后续命令传递。后台处理时不能读取已消失的浏览器会话来推断。旧绑定不就地更改。

## 3. Axon5 生成器与现有队列交接

现有 `InferenceTaskCreated → StartInferenceAttempt → InferenceAttemptStarted → DispatchInference → InferenceDispatchQueued` 保留。重试从 `InferenceRetryStarted` 汇入同一派发路径。Execution 从排队事件接管技术调度，禁止在申请入口、事件监听器和 Worker 各调用一次模型。

| 已有事件 | 推理适配器的动作 | 工作键与冲突处理 |
| --- | --- | --- |
| InferenceDispatchQueued | 建立 submit 工作，默认按部署配置，分级后按冻结等级映射策略 | 同一 taskId、attemptId 只建立一次，重复事件不得把进度改回 submit |
| InferenceCancellationQueued | 把当前工作切换为 cancel，通知执行器 | 与提交共用该尝试的工作项。使旧租约失效，保留已发送证据和待核对回执。取消先到时保留取消意图，阻止迟到的提交 |
| InferenceScanQueued | 唤醒符合条件的 observe 工作 | occurrenceId 只给扫描去重。不得新增尝试或把不确定提交重置为未发送 |

### 公共运行时与推理适配器

生成器在后端代码中注册上述三个事件入口。提交和取消共用同一尝试的工作项，扫描按计划触发标识去重。原有事件消费点接入公共执行器，禁止新增一条并行提交链。领域作者无需声明处理器、策略名称或工作键。现有 `DispatchInference` 表示业务已请求派发，`InferenceDispatchQueued` 并不意味着必须等待下一轮定时扫描。

| 位置 | 负责的代码 |
| --- | --- |
| Axon5 公共执行器 | 提交后唤醒、按资源组领取、并发限制、租约条件写、到期扫描、技术指标 |
| 生成器的 ModelInference 适配器 | 从现有事件提取 taskId、attemptId 或 occurrenceId，选择动作和配置，复核推理状态，解释回执并发送领域命令 |
| 项目手写 Provider | 具体协议、输入转换、远端回执关联和网络超时。不得自行新增推理任务 |
| 部署配置 | 定义可用资源组、调度方式及其与推理动作的映射。调整这些值不修改业务事件 |

### 已支持的部署配置

以下为 Axon5 运行参数示例。公共部分只有执行配置。推理专用部分引用这些配置，保持公共运行时不依赖 ModelInference 类型。

```yaml
medol:
  execution:
    profiles:
      background: { dispatch: QUEUED, concurrency: 2 }
      interactive: { dispatch: IMMEDIATE, concurrency: 4 }
      control: { dispatch: IMMEDIATE, concurrency: 1 }
  inference:
    execution:
      submit: interactive
      control: control
```

省略配置时两个动作均使用 default（QUEUED、并发 1）。显式指定时相同名称合并领取，不同名称隔离线程池。可选 profile 参数 `poll-ms` 覆盖消费端扫描间隔。普通部署仍适用原 `medol.inference.worker-enabled` 和 `medol.inference.poll-ms`。显式引用不存在的配置会导致启动失败。

步骤 B 若通过评审，可扩展推理适配器按已冻结的服务等级选择提交配置。当前运行时只支持部署级 submit 和 control，不解析 byServiceClass。

### 执行和恢复

- 公共执行器只接收信号名、执行配置和适配器提供的领取、处理、延后回调。业务键及未来按 serviceClass 选策略的逻辑留在推理适配器。取消、核对和过期恢复要有可用容量，不能被批量提交耗尽。每个模型服务仍需统一限制总并发。
- 第一阶段复用 `medol_inference_work` 和原有 claim、begin、save、release 语义，未新增数据库迁移。即时通知只在工作项事务提交后触发。定时扫描和通知共用一条领取路径。先保证从事件到工作项的可靠交接，再优化唤醒。
- 公共运行时只负责安全重领和交接。生成器的推理适配器读取当前任务与尝试，校验状态、绑定、期限，调用既有 InferenceProvider.submit、observe 或 cancel。远端返回后先保存回执，再经状态命令推进。已提交但结果未知走 SubmitUnknown，取消不确定走 CancelUnknown。不得因丢失租约或 HTTP 超时直接创建第二次远端任务。
- 业务重试仍由 RetryInference 决定，沿用被冻结的模型和输入，分配新 attemptId。迟到完成与取消并发时按原状态机核对，工作项覆盖不能替代业务裁决。
- [ModelIntegration](builtin-contexts/model-integration.md) 继续提供可选路由、能力与修订快照。现有直接 Provider 和目录路由二选一。服务等级不能隐式重选模型。Triton 等推理服务负责具体计算。

## 4. Medical Imaging 贯通示例

以下是工作台扩展点的接入示意。项目提供 requestAnalysis、readAnalysisHistory 及可信列表 URL。提交函数返回已确认的 analysisId。查询函数按原权限读取，约定尚未投影时返回 null。状态值应以实际查询返回的编码为准。

```ts
import { executeAndAwait, awaitResult } from "@/providers/interaction";

const options = {
  read: readAnalysisHistory,
  classify(row: AnalysisHistory) {
    switch (row.state) {
      case "ResultAccepted": return "success" as const;
      case "ResultRejected":
      case "SubmissionFailed":
      case "ExecutionFailed": return "failure" as const;
      case "Cancelled": return "cancelled" as const;
      default: return "pending" as const;
    }
  },
  resource: "AnalysisHistory",
  listUrl: analysisHistoryUrl,
  signal: controller.signal,
};
const first = await executeAndAwait({
  ...options, submit: requestAnalysis,
  onAccepted: rememberAnalysisId,
  wait: { timeoutMs: 1000, pollMs: 200 },
});
if (first.status === "pending") {
  showProcessing(first.id);
  // 可在稍后以原键继续等待，不重复提交。
  const later = await awaitResult(first.id, { ...options, wait: { timeoutMs: 30000 } });
  renderIfCurrent(later);
} else {
  renderIfCurrent(first);
}
```

工作台在 rememberAnalysisId 中按发起人、租户和帧保存受理键。受理后网络异常或中止时，可以通过 ObservationError.id 核对原申请。访问受限时先恢复权限，不重提任务。观察状态与推理任务状态分开展示。

此处继承[资源刷新策略](interaction-execution.md#全局资源与调用)，单次调用覆盖等待时间。切帧或卸载时中止观察。批量导入可直接调用同一命令，或显式传 `wait: { timeoutMs: 0 }` 仅获取受理键。推理适配器无需知道调用页面。图中刷新提示仅适用于可推流的投影。启用租户或受数据策略保护时，通过原查询补查同一结果。

```mermaid
sequenceDiagram
    participant UI as 检查工作台
    participant I as Interaction
    participant A as ImagingAnalysis
    participant M as ModelInference
    participant E as Execution
    participant P as TritonProvider
    UI->>I: AnalyzeSelectedFrame
    I->>A: RequestAnalysis
    A-->>I: 接受申请并返回 analysisId
    I->>I: 注册观察并读取 AnalysisHistory
    A->>M: SubmitAnalysis 端口创建推理任务
    M->>E: 推理适配器消费 InferenceDispatchQueued
    E->>E: 工作提交后唤醒并领取
    E->>P: 按 attemptId 提交选中帧
    P-->>E: 掩膜回执
    E->>M: 持久化回执后发 CompleteInference
    M-->>A: InferenceCompleted
    A->>A: EvaluateAnalysisResult 与业务裁决
    A-->>I: AnalysisHistory 投影提交后提示
    I->>A: 按权限重查状态和结果引用
    I-->>UI: 限时返回或通知补查
    UI->>A: 取已校验掩膜并核对当前帧
```

上图为成功路径。等待和后续处理并发，前端超时不会阻塞任务。申请发出后，后台可以先于监听器完成。首次快照读取覆盖此竞态。

| 标识 | 使用范围 |
| --- | --- |
| analysisId | 业务申请、AnalysisHistory 主键、交互关联键；该项目用作推理 requestId |
| callerScope + requestId | ModelInference 受理去重，作用域来自受信身份 |
| taskId | 已接受的推理任务，业务使用实际回执建立关联 |
| attemptId | 某次执行及远端回执核对。重试换新 ID |
| snapshotId、instanceId、frameNumber | 业务验证及前端防止错帧叠加，不用于替代任务去重 |

业务成功条件取 `AnalysisHistory.state == ResultAccepted`，来源为 `AnalysisResultAccepted`。模型完成后还要核对任务、版本、快照、帧和掩膜。工作台通过既有受保护的 `GET /api/ultrasound/analyses/{id}` 取掩膜。切换帧时只更新匹配的视图。自动创建复核项、运营统计及审计可独立推进，无需等待它们完成。

独立使用推理上下文时，可以用 `InferenceTaskDetail` 观察任务本身。此时完成仅表示推理任务完成。不能自动替代调用方的业务验收。推理上下文只提供通用任务与结果查询，不内置影像页面交互。

### 时效与超时

| 时间 | 计时与处理 |
| --- | --- |
| 页面响应预算 | 从点击到展示，另含网络、文件加载及渲染。Interaction 的等待时间只是其中一段 |
| 交互等待 | 示例 1000 ms。超时返回处理中，继续使用原 analysisId，不能重提申请 |
| 申请到首次尝试 | 记录自动化延迟。此段尚未进入现有 attempt deadline |
| 尝试期限 | 现有 startedAt 与 timeoutSeconds 计算，包含派发后的排队等待。调用前按剩余时间判定。未发送且明确过期按业务失败处理，已发送则先核对 |
| 模型调用和观察 | Provider 约束单次 I/O，ASYNC 根据剩余预算和服务限制安排观察。即时派发不能消除固定观察间隔造成的延迟 |

首版不新增与现有 deadline 重叠的超时字段。若确有从任务受理时就必须计时、跨越多次重试的业务期限，再单独建模 `expiresAt` 及迟到结果处理。连续扫描的流会话、背压和丢帧规则单独评审，不给普通任务新增 REALTIME 枚举值。

## 5. 增量实施和验证

| 阶段 | 交付与检查 |
| --- | --- |
| 基线 | 用持久化 Axon 事件存储验证重启后事件、处理位置、工作项和投影一致。分别记录申请、任务、尝试、模型调用、结果可读和渲染耗时 |
| 执行 | 对首次提交、重试、取消、扫描各验证唯一消费路径。丢失唤醒可恢复；提交前崩溃可安全领取；发送后崩溃只核对；旧租约无法覆盖新状态 |
| 可选业务分级 | 校验默认等级、越权提级、同请求冲突、重试冻结、旧事件回放、目录绑定及非目录 Provider。确认普通导入不要求配置 Interaction |
| 交互 | 延迟投影、提前完成、订阅断开、等待超时、跨机构访问、用户切帧、失败后恢复。已接受结果只创建一个复核项 |
| 压测 | 分离批量和交互负载，同时测量两者。比较唤醒前后排队 P95、端到端 P95、批量吞吐与饥饿情况。合成影像用于工程验证 |

**分层验收。** 同一份 CodegenModel 更换执行配置后，工作领取时机可以变化，业务事件形状和调用契约保持一致。只改变 frontend 的等待策略时，后台派发次数、模型绑定和尝试编号保持一致。只有启用业务分级的项目才需要验证等级字段和历史迁移。
