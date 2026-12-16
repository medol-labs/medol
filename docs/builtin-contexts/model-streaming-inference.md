# 流式推理能力、绑定与会话（ModelStreamingInference）

[内置模型](../../src/builtin-models/model-streaming-inference.medol) · [模型服务目录](model-integration.md) · [有限推理任务](model-inference.md)

```medol
import data-access
import model-integration as Models deploy Support
import model-streaming-inference as Streaming deploy Support
```

同部署时自动接入模型目录。已有显式 Provider 列表时，需要加入 `provider streamingBinding from ModelStreamingInference.DefineStreamingBinding {}`。只导入流式模块也可以使用手工 Provider。

## 能力目录

一个操作名对应一个不可变版本，例如 `segment.stream.v1` 或 `Segment@v1`。定义时选择一组输入输出格式，并为输入和输出各提供一个自包含的 draft-04 JSON Schema。服务端校验 Schema，拒绝外部引用并规范化对象键顺序。摘要覆盖两个 Schema、格式、状态依赖、结果关联方式及跳帧权限。契约变更使用新版本的操作名。

| 字段 | 选择 |
| --- | --- |
| processingMode | STATELESS 独立处理或 STATEFUL 依赖历史状态 |
| correlationMode | PER_FRAME 单帧、WINDOW 时间窗口或 STREAM 整个流 |
| allowsFrameSkipping | 是否允许跳过输入 |

DefineStreamingCapability 创建 Draft。EnableStreamingCapability 将 Draft 或 Disabled 变为 Enabled。DisableStreamingCapability 暂停新绑定、激活和新会话解析，保留已激活的修订。重新启用时，未禁用的活动绑定恢复可用。查询使用 StreamingCapabilityCatalog。

## 绑定目录

一个能力可以定义多份修订，每个修订号只能使用一次。DefineStreamingBinding 创建 Draft，ActivateStreamingBinding 将其设为 Active。每个能力最多有一个活动修订。切换前先用 DisableStreamingBinding 释放原修订，再激活新的草稿。Disabled 是绑定的终态，回滚也应建立新修订。查询使用 StreamingBindingCatalog。

- 目录入口从已发布修订解析模型版本与预热要求，检查格式、执行方式、并发和批大小，冻结不含凭证的路由。激活前再次核对路由。服务退役后仍可禁用绑定。
- 手工入口由项目实现 DefineStreamingBindingService，负责确认 Provider 和模型的兼容性。返回的 operation 与 schemaDigest 必须与已启用的能力一致。
- 策略中的帧率、缓冲深度、帧与结果时效、空闲和重连超时必须为正数。禁止跳帧时仅允许 BLOCK。首版对有状态或非逐帧关联的能力要求 NATIVE_STREAM，且在途帧和批大小均为 1。
- 定义和状态变化事件保留契约及策略快照。并发激活以事件溯源目录为准，投影视图用于查询和选择。

## 持续推理会话

一个 StreamingInferenceSession 对应一个已授权的逻辑输入流和一份不可变的绑定修订。创建命令只需要 requestId、streamId 和 capabilityId。服务端从可信用户身份确定 callerScope，解析已启用的能力与活动绑定，保存格式、契约摘要、模型版本、并发限制、预热要求和策略。目录绑定额外保存已校验的 ModelStreamingRouteSnapshot。

同一用户以相同 requestId 重试时返回原会话标识，不重新选择绑定。不同的 streamId 或 capabilityId 不得复用同一个请求键。复用请求不会重新打开已结束的会话。

| 阶段 | 状态变化 | 确认条件 |
| --- | --- | --- |
| 创建与资源申请 | Created → Allocating → Ready | 创建事件触发一次分配申请，资源回执必须匹配 allocationId |
| 启动 | Ready → Starting → Running | 工作端确认连接、模型版本及必要的预热 |
| 暂停 | Running → Pausing → Paused | 停止接收新输入并隔离在途输出 |
| 恢复 | Paused → Resuming → Running | 提升输入代次，确认原始数据源和执行状态 |
| 断流 | Running → Reconnecting → Running | 切换输入代次，在超时前恢复同一流 |
| 正常结束 | 任意未终止且未停止中的状态 → Stopping → Stopped → Released | 分别确认停止和资源清理 |
| 异常结束 | 包括 Stopping 在内的运行前或运行中状态 → Failed → Released | 保留 failureReason，确认回收后才进入终态 |

- controlRevision 从 1 开始，每个转换递增。用户控制和工作端回执携带 expectedRevision，旧回执即使再次遇到相同状态也会被拒绝。停止可以抢占未完成的开始、暂停、恢复或重连操作。
- streamEpoch 从 1 开始，在请求恢复和开始重连时递增。数据面应立即丢弃旧代次的输入和结果。资源分配代次由 StreamAllocation 单独管理。
- StreamingSessionList 提供控制所需状态与版本，StreamingSessionDetail 额外展示冻结的能力和策略。多用户部署应导入 data-access，才能按 identity.userId 启用行级查询隔离。控制命令独立核对创建者身份。
- 应用需提供唯一的 StreamingSourceAuthorizer 实现，核查用户、逻辑流、能力和输入格式。未配置或存在多个实现时拒绝新建。设备、患者和检查的授权关系由业务系统维护。

## 资源分配与租约

每个会话使用一个 allocationId。会话的 SessionAllocationRequested 事件通过 OpenStreamAllocation 自动化创建 StreamAllocation。处理器忽略重复投递和已经停止的会话。工作端命令仅在后端开放。

| 路径 | 转换 | 约束 |
| --- | --- | --- |
| 申请与启动 | Requested → Granted → Active | 可信分配器预留容量后提交资源池、Worker、分配代次和 UTC 截止时间。只有活动租约允许确认会话就绪 |
| 分配失败 | Requested → Rejected | 使用拒绝原因枚举，仍在等待分配的会话同步进入 Failed |
| 续租 | Active → Active | 核对当前租约版本，截止时间必须延长。停止或失败后不能续租 |
| 主动释放 | Granted 或 Active → Releasing → Released | 会话已停止或失败，等待资源实际归还确认 |
| 超时回收 | Granted、Active 或 Releasing → Expired → Reclaimed | 截止时间到达时禁止继续使用。未结束会话在同一次事件追加中进入 Failed。分配器确认回收后才能释放会话 |

会话释放需要确认资源已归还、已回收、申请被拒或从未产生分配。只有超时事件时仍需等待清理。已过期的分配不能复活，新的分配需要新会话。

| 标识 | 作用 |
| --- | --- |
| controlRevision | 对应会话控制操作，避免旧的启停回执改变新状态 |
| streamEpoch | 对应输入流，隔离恢复或重连前的帧 |
| allocationEpoch | 分配器签发的正整数，配合 allocationId、sessionId 和 workerId 校验资源持有者 |
| leaseRevision | 授予时为 1，每次成功续租递增。扫描器携带扫描时的版本，防止误收已续租的资源 |

## 恢复检查点与运行监控

StreamAllocationStatus 展示资源池、Worker、租约、分配状态、拒绝原因及最新 StreamCheckpoint。检查点记录同一输入代次的接收、处理和交付位置，满足 `0 ≤ delivered ≤ processed ≤ accepted`。位置在同一代次内不能倒退，新代次可从新的序号开始。仅在需要恢复证据的边界记录。检查点不含原始帧或模型内部状态，不能单独恢复有状态模型。

StreamingInferenceMetrics 按分配展示最新 StreamMetricsWindow 与资源状态。使用 sessionId 关联会话详情。每个窗口记录输入、处理、交付和丢弃帧数、过期与拒绝结果、队列深度、在途帧、推理 P50/P95、端到端 P95、累计重连次数以及可选的最近帧与结果时间。窗口使用 UTC，按时间顺序写入，禁止重叠。输入、处理和交付帧率分别用各自计数除以窗口秒数。端到端延迟需要查看器与采集端的测量证据，无法测量时留空。

只在租约有效时提交检查点和低频汇总窗口。实际帧、推理结果、单帧耗时和传输心跳不写入领域事件。两个视图沿用 StreamingOwnerAccess，通过 data-access 启用调用者过滤。

## 实施范围

Axon5 生成器已提供租约扫描和到期判定。默认每 5 秒扫描一次，每次最多 100 条。该扫描只处理已签发的租约。等待分配超时由分配器提交 ALLOCATION_TIMEOUT 拒绝，建连、空闲和重连超时由后续工作端处理。当前未接入 GPU 资源池、物理回收执行器或采集链路。没有分配器时会话停在 Allocating，资源申请停在 Requested。
