# 模型推理（ModelInference）

[内置模块目录](README.md) · [内置模型](../../src/builtin-models/model-inference.medol) · [导出与状态测试](../../src/lib/modelInference.test.ts)

业务只需一次直接调用时，可使用 [AI Integration](ai-integration.md) 或普通 port。需要固定模型版本、异步执行、取消、重试或保留结果历史时，可导入 ModelInference。影像检查、评分等级、人工审核和展示都由调用业务建模。

Axon5 生成器已提供 [Execution 公共运行时](../interaction-execution.md#3-execution-生成器公共运行时)，复用现有推理任务和工作表。调用方可使用 [Interaction](../interaction-execution.md#2-interaction-生成器公共运行时) 等待推理任务或业务验收结果。[推理接入方案](../model-inference-execution.md) 中的业务分级仍是设计提案。

## 可选的模型服务目录

同部署导入 [ModelIntegration](model-integration.md#与-modelinference-衔接) 后，CodegenModel 的 `modelIntegration.deployments[].inference` 描述如何通过目录解析现有 DefineBinding 的参数、按 attemptId 关联执行、选择同步或异步动作以及在哪些事件冻结路由。需要限定接入方时，在 `extend Models` 中声明 `provider inferenceBinding from ModelInference.DefineBinding {}`，Models 为目录别名。目录修订和业务 schemaDigest 分别管理。

Axon5 提供[目录绑定接口](model-integration.md#http-入口)，Refine 在 DefineBinding 表单增加目录选项。绑定、任务和完成事件保存 modelRoute 快照，执行、观察、取消及重试使用固定修订，目录不可用时禁止改走其他 Provider。现有任务输入、历史事件及 YAML 和自定义 Provider 运行路径保持不变。

## 接入方式

最小导入在目标部署生成领域模型和 Axon5 推理运行时。需要配置 Provider，并使用具有 UUID 身份的调用者。多用户系统建议同时导入 data-access。

```medol
import model-inference as Inference deploy Support
```

需要按用户过滤任务并定期扫描时，使用完整示例。以下两个示例任选其一。

```medol
import data-access
import model-inference as Inference deploy Support
import scheduling as Schedules deploy Support

extend Schedules {
  provider scheduledCommand from ModelInference.ObserveDueInferences {
    occurrenceId occurrenceId
  }
}
```

`Inference` 是导入别名，调度目标使用真实上下文名。`occurrenceId` 只标识一次扫描。仍需配置 [Scheduling](scheduling.md) 并创建周期计划。可另行导入 AI Integration，没有隐式依赖。

模型含三个 concept、22 个命令切片、7 个读模型切片和 4 条 automation。导入后可在 CodegenModel 的 capabilityImports、deployments、slices 和 transitions 中检查这些声明。Axon5 生成器仅在显式导入且本部署包含 ModelInference 时生成七个端口的默认实现、运行时、数据库迁移和测试。Refine 复用通用页面，自动排除内部执行命令。

## Axon5 运行配置

在部署的 Spring 配置中声明服务，绑定的 `providerKey` 填 `scoring`。一个键必须且只能匹配一个 Provider。地址和令牌由部署方管理。生产环境使用 HTTPS，令牌通过密钥管理服务或环境变量注入。

```yaml
medol:
  inference:
    poll-ms: 1000
    providers:
      scoring:
        url: https://models.example.org/inference
        token: ${SCORING_TOKEN:}
```

默认使用独立于 Spring 定时任务的公共执行线程池。内置 default 配置采用 QUEUED、并发 1，提交和控制共用一个领取入口。工作线程默认跟随 `spring.flyway.enabled`，未配置时启用。使用外部迁移工具时先创建队列表，再显式设置 `medol.inference.worker-enabled=true`。暂停消费可设置为 false，已提交的排队事件仍会写入数据库。

### 任务等级

每个任务在创建时确定一个 `InferenceServiceClass`。默认等级 `BATCH` 用于普通批处理，`INTERACTIVE` 用于服务端确认的交互请求。调用方仍只传 requestId、operation 和 inputJson。应用可注册一个 `InferenceServiceClassPolicy` Bean，根据已认证的调用者、业务申请和已验证的绑定判定等级。缺少业务策略时采用 BATCH。不要从输入 JSON 或客户端请求头直接读取等级。

同一调用者重复提交相同 requestId 和输入时复用原任务。首次尝试、失败后的重试、派发和完成都从 InferenceTaskCreated 继承 serviceClass，回放时不执行策略。任务列表、详情、尝试历史、观察目录和推理结果支持按等级查询。

升级时重新导出模型并生成工程。历史事件缺少 serviceClass 时按 BATCH 读取。Flyway 迁移 V2026121601 为已有投影表补列，存量记录按 BATCH 处理。旧版导出模型仍生成旧版创建接口，不启用分级。

### 即时执行与隔离

新版 Axon5 生成器按任务创建时确定的 serviceClass 分配提交工作。观察、取消和已发出请求的恢复使用 control。以下数值只用于演示，部署时应根据模型服务容量和业务流量设定。

```yaml
medol:
  execution:
    profiles:
      fast: { dispatch: IMMEDIATE, concurrency: 2, poll-ms: 100 }
      background: { dispatch: QUEUED, concurrency: 1, poll-ms: 500 }
      control: { dispatch: IMMEDIATE, concurrency: 1 }
  inference:
    execution: { submit: background, interactive: fast, batch: background, control: control }
    observation:
      interactive: { initial-ms: 100, max-ms: 1000 }
      batch: { initial-ms: 1000, max-ms: 5000 }
    limits:
      interactive: { per-second: 10, max-in-flight: 2 }
      batch: { per-second: 2, max-in-flight: 1 }
```

每个 profile 对应一个本实例线程池。两个等级未指定 profile 时各自沿用 submit，submit 和 control 默认使用 default。共用同一个 profile 就会共用线程。IMMEDIATE 在工作项写事务提交后唤醒执行器，QUEUED 依赖周期扫描。`poll-ms` 覆盖 `medol.inference.poll-ms`，也决定错过唤醒或限流后补查的频率。等级与 SYNC、ASYNC 协议以及浏览器等待方式相互独立。

同一数据库的所有 Worker 应使用相同配额。每个等级独立核算，所有模型和调用者共用该等级的额度。per-second 统计最近一秒获准发送的尝试数，max-in-flight 统计已获准发送但工作项尚未结束的尝试数。未设置或为 0 表示关闭对应限制，负数会阻止 Worker 启动。数据库在提交前锁定对应等级的记录，核对两项配额并记录发送意图后提交事务，调用模型期间不持锁。异步受理、提交结果不明和取消中的尝试继续占用名额，直到队列核对完成。控制动作不消耗提交额度。

同级工作先按到期时间、再按入队序号领取。限额用完时保留待提交工作，不消耗新的尝试次数，原截止时间继续生效。不可用的下游可能长时间占满在途名额，部署时应监控各等级积压和未确认尝试。独立线程池和配额不保证下游 GPU 资源独占。

升级时先停止旧 Worker，应用 `V2026121602__inference_admission.sql` 后再启动新版。迁移保留原工作项、租约、回执和到期时间，旧在途尝试保守计入 BATCH。待提交项的等级若与冻结任务不同，将在发送前重新路由。不要让不检查配额的旧 Worker 和新版同时消费。

### 异步回执与结果观察

使用任务等级的工程需要在启动新版 Worker 前应用 `V2026121603__inference_observation.sql`。该迁移保留原到期时间和租约，新增观察轮次和已接受的最大通知序号。

ASYNC 任务收到 accepted 或 running 后，INTERACTIVE 首次等待 100 ms，随后为 200、400、800 ms，之后每次最多等待 1 秒。BATCH 从 1 秒起步，逐步延长至 5 秒。每次等待从本次处理完成开始计算。配置必须满足 `1 <= initial-ms <= max-ms <= 86400000`。通信异常或不匹配的回执使用该等级的最大间隔。剩余时间较短时将下次核对安排在截止点，超过期限的已发送任务每 30 秒核对一次。截止时间不代表远端已经停止。

控制通道使用 IMMEDIATE 时，在每次处理后按队列中最早的待观察时间设置一个定时器，更早的工作到来可提前唤醒。QUEUED 仍按扫描周期处理。数据库租约决定谁能执行，时间间隔不包含线程排队和远端响应开销。进程重启或跨副本错过提示后，扫描按已保存的到期时间恢复。ObserveDueInferences 只触发扫描，保留尚未到期的退避时间。

如提供方支持回调，业务系统可在手写适配器中注入 `InferenceObservationHints`，完成来源认证后调用 `request(providerKey, taskId, attemptId, executionId, sequence)`。providerKey 应来自经认证的服务身份。每次尝试使用独立的非负递增序号。存在远端句柄时必须传入同一 executionId。该方法只接受当前异步任务的有效尝试，重复、乱序、取消中和已结束的通知返回 false。提交或观察期间到达的更新会在释放租约后再次触发核对。

生成器不开放公共回调 URL。通知只提前查询，不能上传结果或修改任务状态。Worker 通过冻结的提供方核对，继续校验尝试、远端句柄、实际版本和输出契约。丢失提交响应时按原 attemptId 核对，不自动重发提交。若远端无法按尝试编号查找未知提交，需要人工核对。

### HTTP 协议

内置 HTTP Provider 向基址下的 `/submit`、`/observe`、`/cancel` 发送 JSON POST。三个接口均传 taskId、attemptId、operation、modelVersion 和 executionMode，已受理时附 executionId。仅提交时传 input。幂等键为 `Idempotency-Key: <attemptId>-<action>`。配置 token 时发送 Bearer 令牌。服务端需支持按 attemptId 核对未知提交，即使尚未返回 executionId。

```json
{
  "taskId": "62493baa-3640-4d29-92cb-892b16f2fbf2",
  "attemptId": "1c2aae65-0957-41e3-95b9-d966dca58184",
  "operation": "Score@v1",
  "modelVersion": "v1",
  "executionMode": "ASYNC",
  "input": {"value": 7}
}
```

HTTP 2xx 回执均须带原 attemptId 和以下小写 status。同步服务可直接返回 completed，异步服务通常先返回 accepted。业务侧通过任务和结果读模型获取输出。

| status | 其他字段及处理 |
| --- | --- |
| accepted、running | 首次受理需非空 executionId。运行中可附整数 progressPercent（0 到 100） |
| completed | actualVersion 必须等于冻结版本，output 是符合冻结契约的 JSON 值 |
| failed | 明确失败，附 reasonCode 和 retryable。重试需另发 RetryInference |
| cancelled、denied | 明确取消或拒绝取消，仅在取消处理中有效 |

例如，同步接口可以直接返回以下回执。

```json
{
  "attemptId": "1c2aae65-0957-41e3-95b9-d966dca58184",
  "status": "completed",
  "actualVersion": "v1",
  "output": {"score": 7}
}
```

提交调用按剩余期限等待，单次 HTTP 等待最长 3600 秒，观察及取消最长 30 秒。无有效回执、非 2xx 或提交超时会进入核对流程，不自动发起第二次提交。超出期限后对已发送的请求降低观察频率，无法确认时需人工核对。服务协议不兼容时，在手写 infrastructure 目录提供实现 `modelinference.runtime.InferenceProvider` 的 Spring Bean，该键不要同时配置 HTTP 地址。自定义实现负责核对远端身份和回执关联。

输入和输出使用自包含的 JSON Schema draft-04，暂不支持 `$ref`。运行时按键名排序后对紧凑 JSON 计算 SHA-256，数组顺序保留。文件引用的业务授权、预处理和专业结果展示由应用负责。

## 从定义能力到调用

| 步骤 | 建模入口 | 契约 |
| --- | --- | --- |
| 发布能力 | DefineCapability → EnableCapability | 提供含契约版本的唯一 operation、inputSchema、outputSchema。普通 port 校验两份 JSON Schema 并计算规范化 schemaDigest |
| 注册服务修订 | DefineBinding | 从已启用能力目录选择 capabilityId，派生 operation 和 schemaDigest。填写 revision、providerKey、modelVersion、executionMode、timeoutSeconds、maxAttempts 和 supportsCancellation |
| 激活绑定 | ActivateBinding | 一个能力同一时刻最多一个活动修订。先 DisableBinding 再切换，切换空窗拒绝新任务 |
| 提交业务请求 | CreateInferenceTask | 只提交 requestId、operation、inputJson。系统生成 taskId，普通 port 提供可信 callerScope、输入摘要、创建时间和绑定快照 |
| 获取结果 | InferenceCompleted → InferenceResult | 调用业务按 requestId 关联申请，按 taskId 和 attemptId 去重。业务解释或审核失败只重试消费 |

InferenceCapability 的状态为 Draft、Enabled、Disabled。DisableCapability 后可以重新启用。InferenceBinding 的状态为 Draft、Active、Disabled。两者均保留不可变定义。更换输入输出契约时定义新 operation，例如从 Score@v1 升到 Score@v2。兼容的模型升级只需新绑定修订。停用阻止新任务，已有任务继续使用冻结快照。providerKey 指向部署配置，密钥不进入事件。

首版通过 DefineCapability 的运行时命令建模注册。inputSchema、outputSchema、inputJson、outputJson 均为 Text，未引入新的 provider DSL。建模期的 value 类型自动转换为 JSON Schema 仍待实现。契约校验需按任务冻结的摘要解析原始定义，不能使用最新修订替代。

## 任务生命周期

每个任务最多一个活动尝试。首次和重试使用不同的 attemptId。同一尝试的网络重投必须保持原 ID。SYNC 可从 Submitting 直接完成，ASYNC 通常先返回 executionId。两种方式共享终态和历史。

| 当前状态 | 命令 | 事件 | 新状态 |
| --- | --- | --- | --- |
| Initial | CreateInferenceTask | InferenceTaskCreated | Created |
| Created | StartInferenceAttempt | InferenceAttemptStarted | Submitting |
| Failed | RetryInference | InferenceRetryStarted | Submitting |
| Submitting | MarkSubmissionUnknown | InferenceSubmissionUnknown | SubmitUnknown |
| Submitting | DispatchInference | InferenceDispatchQueued | Submitting |
| Submitting, SubmitUnknown | RecordAcceptance | InferenceAccepted | Running |
| Running | RecordInferenceProgress | InferenceProgressRecorded | Running |
| Created | CancelCreatedInference | CreatedInferenceCancelled | Cancelled |
| Running | CancelInference | InferenceCancellationRequested | Cancelling |
| Cancelling | DispatchCancellation | InferenceCancellationQueued | Cancelling |
| Cancelling | MarkCancellationUnknown | InferenceCancellationUnknown | CancelUnknown |
| Cancelling, CancelUnknown | ConfirmCancellation | InferenceCancelled | Cancelled |
| Cancelling, CancelUnknown | RecordCancellationDenied | InferenceCancellationDenied | Running |
| Submitting, Running, Cancelling, SubmitUnknown, CancelUnknown | CompleteInference | InferenceCompleted | Completed |
| Submitting, Running, Cancelling, SubmitUnknown, CancelUnknown | FailInference | InferenceFailed | Failed |

- **提交结果未知**。提交超时进入 SubmitUnknown。按 attemptId 找回远端任务。只有提供方支持同键幂等时才可重发。无法核对时交由人工处理，禁止直接重试或确认取消。
- **普通观察失败**。已受理任务保持 Running，记录诊断并退避。成功观察通过 RecordInferenceProgress 记录 0 到 100 的进度和 observedAt。进度达到 100 仍需明确的完成回执。
- **取消结果未知**。取消超时进入 CancelUnknown。远端拒绝时回到 Running，明确取消时进入 Cancelled。取消期间若先收到有效结果，允许完成。终态冲突交由核对。
- **失败与重试**。明确执行失败才进入 Failed。maxAttempts 包括第一次。RetryInference 从列表派生 failedAttemptId，生成新的 attemptId。attemptNo 由领域决策从首次 1 开始按历史递增，时间端口提供 startedAt 与 deadline。重试不修改输入和绑定。更换输入或模型应创建新请求。

### 事件计算与状态断言

```text
attemptNo: Long derived = 1
attemptNo: Long derived = InferenceTask.attemptNo + 1
progressPercent: Int? derived = null
assert CompleteInference.attemptId == InferenceTask.attemptId
assert RetryInference.failedAttemptId == InferenceTask.attemptId
assert InferenceTask.attemptNo < InferenceTask.maxAttempts
```

以上是不同切片的字段与表达式摘录。首次编号为 1，重试对恢复的领域状态做整数加法。拒绝示例从 given 事件中读取状态值，不能用本次命令提交的同名字段代替。计算语法见[字段来源](../field-lineage.md)。需要同时升级 MEDOL 和 Axon5 生成器并重新导出。

## 自动化与外部执行

| 事件 | Automation | 发出命令 |
| --- | --- | --- |
| InferenceTaskCreated | StartInference | StartInferenceAttempt |
| InferenceAttemptStarted | DispatchInitialInference | DispatchInference |
| InferenceRetryStarted | DispatchRetry | DispatchInference |
| InferenceCancellationRequested | QueueCancellation | DispatchCancellation |

DispatchInference、DispatchCancellation 和 ObserveDueInferences 的 port 分别产生 InferenceDispatchQueued、InferenceCancellationQueued 和 InferenceScanQueued。前两条命令分别显式保持 Submitting 和 Cancelling，生成器在调用端口前检查阶段和尝试标识。扫描命令不改变单个任务。worker 提交、观察、取消远端任务后，再根据回执调用上表的状态命令。定时扫描独立于四条 automation。

Axon5 在排队事件提交后写入 `medol_inference_work`，按 taskId 和 attemptId 去重。每个执行线程每轮最多领取 16 项，检查任务状态和尝试标识后持租约执行。发送前持久化动作，收到回执后先保存再发状态命令。进程中断后，已保存的回执可重新处理，已发送且无回执的尝试只做核对。自动化与队列处理器禁止重放。工作线程默认定期轮询，Scheduling 可额外触发扫描并唤醒待观察项，按 occurrenceId 去重。

首次启用需运行 Flyway 迁移 `V2026121501__inference_queue.sql`。目录和请求使用新增的 Axon 事件标签 `inferenceCatalog` 与 `inferenceRequest`。已有试验数据的部署需先评估旧事件标签回填和在途任务迁移，重新投影不会自动补标签。

接入已有 AI 协议前，确认是否支持幂等提交、观察、实际版本返回及取消，避免同一请求走两条提交路径。

## 校验边界

| 层次 | 已声明的约束 | 执行注意事项 |
| --- | --- | --- |
| 生命周期 | 上表前序状态及终态保护 | 处理回执时还需原子比较当前尝试和任务版本 |
| expression | operation 唯一，capabilityId 与 revision 组合唯一，修订、超时和次数大于零，进度范围，操作名、远端标识及实际版本非空 | 校验导出的表达式，持久层处理并发唯一性 |
| 领域状态断言 | 回执及派发的 attemptId、完成版本、取消支持、失败尝试 ID、可重试标记和尝试次数上限 | Axon5 在决策中校验，带 port 的命令也在调用前校验 |
| eligible | 绑定选择已启用能力，重试选择可重试失败，运行中取消要求支持取消 | 读模型可能滞后，不能替代权威状态 |
| rule 和拒绝场景 | 无活动绑定、请求冲突、输入输出不合法、产物权限等 | Axon5 运行时处理绑定、幂等与契约校验。业务负责产物授权 |

运行时先按可信 callerScope 与 requestId 原子查重。同一操作和输入摘要返回已有 taskId，即使绑定已切换。不同操作或输入拒绝复用。同一能力的激活需要串行校验。旧 attemptId、过期取消和重复终态回执不得覆盖当前结果。完成时核对实际版本、输出摘要、Schema 和产物权限。InferenceCompleted 保留原始请求关联、绑定快照和实际输出，重放时不重复推理。

## 两个应用如何共用推理上下文

下列 JSON 并列展示操作、输入和输出。实际调用时将 input 对象序列化到 inputJson，将 output 对象序列化到 outputJson，分别用于创建与完成命令。大对象通过 artifactRef 引用有版本的不可变清单，清单保存内容摘要、类型和对象列表。事件不保存临时访问链接或密钥。读取时重新鉴权。清单和产物保留期应覆盖业务追溯需求，过期后明确标示不可用，重放不重新推理。

### CT 分割

```json
{
  "operation": "SegmentVolume@v1",
  "input": { "volume": { "artifactRef": "volume-42-r1" } },
  "output": {
    "mask": { "artifactRef": "mask-71-r1" },
    "geometry": { "artifactRef": "transform-71-r1" }
  }
}
```

影像业务在 AnalysisRequested 后以分析申请 ID 作为 requestId。模型服务异步执行。业务消费 InferenceCompleted，核对源序列、坐标系和空间变换后才追加 ImageAnalysisCompleted。空间映射不一致时记录 ImageAnalysisRejected，阻止叠加展示。自定义页面读取影像业务视图，人工修正产生独立事件并保留原始输出。

### 结构化预测

```json
{
  "operation": "PredictChurn@v1",
  "input": { "inactiveDays": 30, "orderCount": 12 },
  "output": { "probability": 0.73 }
}
```

业务以评分申请 ID 作为 requestId。模型服务同步返回。契约要求概率在 0 到 1 之间。业务按自身规则版本划分等级，追加 CustomerRiskAssessed 并更新列表。阈值调整可使用原始概率重新评估，保留原结果。

两例共用任务、尝试、版本和恢复逻辑。替换业务只需更换契约、绑定、输入准备、消费逻辑和界面。生成器不得按示例中的操作名、数据类型或业务字段分支。

## 读模型与权限

| 读模型 | 主键 | 用途 |
| --- | --- | --- |
| InferenceCapabilityCatalog | capabilityId | 版本化操作、输入输出 Schema、摘要、启用状态 |
| InferenceBindingCatalog | bindingId | 服务修订、执行方式、限制与激活状态 |
| InferenceTaskList | taskId | 请求、模型、当前尝试、状态、进度和操作资格，不含输入输出正文 |
| InferenceTaskDetail | taskId | 绑定快照摘要、尝试上限、时间和结果状态 |
| InferenceAttemptHistory | attemptId | 按 taskId 查各次执行、远端句柄、进度、失败原因及结束时间 |
| InferenceObservationCatalog | attemptId | 扫描候选、远端句柄、期限、最后观察时间和状态 |
| InferenceResult | taskId | 成功结果、契约及绑定标识、预期与实际版本、输出及摘要 |

InferenceObservationCatalog 也订阅终态事件。查询时必须过滤状态并核对当前 attemptId，不能直接扫描全部行重复投递。普通观察只处理 Running，恢复流程另行检查 Submitting、SubmitUnknown、Cancelling 和 CancelUnknown。InferenceRetryStarted 显式清空进度、观察时间、失败原因、失败时间、重试标识和远端句柄。任务列表和详情只更新各自声明的字段。按 attemptId 建立的历史投影保留上一条尝试。单次耗时按尝试起止时间计算。

前两个目录使用 InferenceCatalogAccess，需通过 API 权限限制管理操作。其余五个视图使用 InferenceOwnerAccess，首版以可信用户 UUID 为 callerScope。显式导入 [data-access](data-access.md) 后才启用 identity.userId 范围过滤。未导入时没有行级隔离。内部跨用户扫描应由受授权的工作服务访问独立队列，禁止通过放宽用户视图权限实现。

InferenceAdministrator、InferenceCaller、InferenceOperator 和 InferenceWorker 是职责声明。Axon5 仅为目录管理、创建、取消和重试暴露 HTTP 命令。创建、取消和重试使用可信命令元数据 userId，取消和重试要求任务归属匹配。工作命令仅供内部命令总线调用。应用需配置操作权限，并按实际身份授权访问产物。目前只支持共享上下文。生成器会拒绝租户作用域内的 ModelInference 部署。

## 验证

在 medol 根目录运行 `node --import tsx --test src/lib/modelInference.test.ts`。测试覆盖导入、状态路径、规格导出、快照映射、调度绑定、自动化和权限元数据。在生成的 Axon5 工程运行 `./mvnw test`。ExecutionRuntimeTest 覆盖事务提交与回滚、资源隔离、并发上限及扫描恢复。InferenceRuntimeTest 覆盖契约、去重、租约恢复及本地 HTTP 协议。仅包含推理上下文或推理与模型目录的部署还生成 InferenceFlowTest，使用测试 Provider 和内存事件存储验证从注册到查询结果的流程。生产部署仍需针对真实模型服务、并发竞争、数据库恢复和权限隔离进行联调。
