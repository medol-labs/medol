# 流式推理能力、绑定与会话（ModelStreamingInference）

[内置模型](../../src/builtin-models/model-streaming-inference.medol) · [模型服务目录](model-integration.md) · [有限推理任务](model-inference.md)

```medol
import data-access
import model-integration as Models deploy Support
import model-streaming-inference as Streaming deploy Support
```

同部署时自动接入模型目录。已有显式 Provider 列表时，需要加入 `provider streamingBinding from ModelStreamingInference.DefineStreamingBinding {}`。只导入流式模块也可以使用手工 Provider。

## 能力目录

一个操作名对应一个不可变版本，例如 `segment.stream.v1` 或 `Segment@v1`。定义时选择一组输入输出格式，并为输入和输出各提供一个自包含的 draft-04 JSON Schema。服务端校验 Schema，拒绝外部引用并规范化对象键顺序。摘要覆盖两个 Schema、格式、状态依赖、结果关联方式、连续性、跳帧及恢复权限。契约变更使用新版本的操作名。

| 字段 | 选择 |
| --- | --- |
| processingMode | STATELESS 独立处理或 STATEFUL 依赖历史状态 |
| correlationMode | PER_FRAME 单帧、WINDOW 时间窗口或 STREAM 整个流 |
| continuity | INDEPENDENT、GAP_TOLERANT 或 CONTIGUOUS |
| allowsFrameSkipping | 是否允许跳过输入 |
| allowsRestart | 是否允许断流后重置模型状态 |
| allowsResume | 是否允许从已验证的模型状态恢复 |

DefineStreamingCapability 创建 Draft。EnableStreamingCapability 将 Draft 或 Disabled 变为 Enabled。DisableStreamingCapability 暂停新绑定、激活和新会话解析，保留已激活的修订。重新启用时，未禁用的活动绑定恢复可用。查询使用 StreamingCapabilityCatalog。

## 绑定目录

一个能力可以定义多份修订，每个修订号只能使用一次。DefineStreamingBinding 创建 Draft，ActivateStreamingBinding 将其设为 Active。每个能力最多有一个活动修订。查询使用 StreamingBindingCatalog。回滚时建立新修订。

| 操作 | 条件与效果 | 现有会话 |
| --- | --- | --- |
| SwitchStreamingBinding | bindingId 必须仍是活动修订，replacementBindingId 必须是同一能力下可用的草稿。重新校验目标路由，原子追加旧修订的 Switched 和新修订的 Activated。旧修订进入 Retired | 继续使用原快照 |
| RetireStreamingBinding | 活动修订进入 Retired，释放活动名额 | 继续使用原快照 |
| DisableStreamingBinding | 保留原有禁用入口，活动修订进入 Disabled | 继续使用原快照 |
| RevokeStreamingBinding | Active、Retired 或 Disabled 均可进入 Revoked。不会移除其他活动修订 | 立即拒绝新执行、续租及交付，扫描器以 BINDING_REVOKED 终止仍未结束的会话 |

切换校验或事件追加失败时，原活动修订仍然有效。投影可能短暂落后，创建会话时从权威目录选择绑定。

- 目录入口从已发布修订解析模型版本与预热要求，检查格式、执行方式、并发和批大小，冻结不含凭证的路由。激活前再次核对路由。服务退役后仍可禁用绑定。
- 手工入口由项目实现 DefineStreamingBindingService，负责确认 Provider 和模型的兼容性。返回的 operation 与 schemaDigest 必须与已启用的能力一致。还需返回实际路由摘要 routeDigest，并在选择 RESUME 时核实 Provider 支持恢复。
- 策略中的帧率、缓冲深度、帧与结果时效、空闲和重连超时必须为正数。禁止跳帧时仅允许 BLOCK。首版对有状态或非逐帧关联的能力要求 NATIVE_STREAM，且在途帧和批大小均为 1。
- 定义和状态变化事件保留契约及策略快照。并发激活以事件溯源目录为准，投影视图用于查询和选择。

## 输入连续性

| continuity | 绑定约束 | 运行约束 |
| --- | --- | --- |
| INDEPENDENT | maxGapFrames 为 0 | 由 allowsFrameSkipping 决定能否跳帧 |
| GAP_TOLERANT | 允许跳帧，maxGapFrames 为正数 | 单次缺失帧数不得超过上限 |
| CONTIGUOUS | 禁止跳帧，要求 BLOCK，maxGapFrames 为 0 | 任何缺口都中断当前会话 |

数据面应在送入模型前调用 StreamContinuity.accepts 检查相邻输入间缺失的帧数。低频窗口的 maxSequenceGap 表示同一代次内最大连续缺失帧数，需涵盖跨窗口的缺口。有丢帧时必须报告正数。服务端发现违反契约的窗口时，在同一次追加中记录窗口并以 CONTINUITY_LOST 终止会话。后续业务可决定是否创建新会话。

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

StreamPolicy.resources 指定 resourceClass、resourcePoolKey 和正整数 capacityUnits。会话将冻结的资源需求及 capacityScope 传递给申请事件和 StreamAllocationStatus。目录绑定使用 serviceRevisionId 作为容量范围，手工绑定使用 bindingId。

分配器预留容量后提供 StreamResourceGrant，包括 capacityScope、reservationId、resourceClass 和 grantedCapacityUnits。池、范围和类别必须匹配，授予量不得低于申请量。应用需提供唯一的 StreamReservationVerifier，授予、激活和续租时只读核验预留记录、持有者、代次和有效期。缺少验证器时拒绝执行。

同一事件存储内的 StreamCapacity 按服务修订限制 maxConcurrentStreams，拒绝重复占用同一 reservationId。过期、停止、撤销都不会归还名额。只有确认物理释放或回收才归还。跨部署、跨任务等级的物理容量与配额由外部分配器统一管理。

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

## 会话与资源联动

| 触发事实 | 处理 |
| --- | --- |
| StreamAllocationRejected、StreamAllocationExpired | 通过 FailStreamingSession 决策原子追加失败事件。停止期间取消等待中的申请保留原停止流程，已终止会话保留原结果 |
| StreamingSessionStopped、StreamingSessionFailed | 清理扫描拒绝未授予的申请，或通过 ReleaseStreamAllocation 请求归还已授予的资源 |
| StreamAllocationReleased、StreamAllocationReclaimed、StreamAllocationRejected | 扫描器发出 ConfirmSessionReleased，由会话复核控制版本和实际清理状态 |

## 恢复检查点与运行监控

StreamAllocationStatus 展示资源池、Worker、租约、分配状态、拒绝原因及最新 StreamCheckpoint。检查点记录同一输入代次的接收、处理和交付位置，满足 `0 ≤ delivered ≤ processed ≤ accepted`。位置在同一代次内不能倒退，新代次可从新的序号开始。仅在需要恢复证据的边界记录。检查点不含原始帧或模型内部状态，不能单独恢复有状态模型。

StreamingInferenceMetrics 按分配展示最新 StreamMetricsWindow 与资源状态。使用 sessionId 关联会话详情。每个窗口记录输入、处理、交付和丢弃帧数、过期与拒绝结果、队列深度、在途帧、推理 P50/P95、端到端 P95、累计重连次数以及可选的最近帧与结果时间。窗口使用 UTC，按时间顺序写入，禁止重叠。输入、处理和交付帧率分别用各自计数除以窗口秒数。端到端延迟需要查看器与采集端的测量证据，无法测量时留空。

高频延迟与排队样本由 StreamTelemetry.sample 校验执行身份后发送到 StreamTelemetrySink，不推进空闲时钟，不写事件。未配置接收器时不保存瞬时样本。持久化检查点和指标窗口仍归属 StreamAllocation，分别由 checkpointIntervalSeconds、metricsIntervalSeconds 控制最短写入间隔，使用服务端 UTC 时间。两个间隔都必须为正数，指标间隔必须小于空闲超时。建议为传输延迟留出余量。

只在租约有效时提交检查点和低频汇总窗口。实际帧、推理结果、单帧耗时和传输心跳不写入领域事件。两个视图沿用 StreamingOwnerAccess，通过 data-access 启用调用者过滤。

## 执行确认与持续授权

工作端在就绪、启动、暂停、恢复、断流、重连确认及活动期间的失败上报中提交 StreamExecutionIdentity。服务端核对当前会话的 allocationId、workerId、allocationEpoch 和 streamEpoch，另行检查 controlRevision 与租约截止时间。停止时若尚无活动执行者，可省略执行身份。工作端调用只开放给可信的内部适配器，执行身份字段用于隔离旧回执，调用方身份认证由适配器负责。

每次进入 Running 前提交 StreamExecutionEvidence。实际模型版本、契约摘要、路由摘要必须与冻结值一致，需要预热的模型还必须报告预热完成。证据来自实际执行端。目录入口使用 ModelStreamingRouteSnapshot.routeDigest，手工入口由绑定服务提供对应摘要。

StreamingSourceAuthorizer.resolve 返回 StreamSourceIdentity 或空值。streamId 必须匹配，sourceRevision 为正数，authorizationScopeId 标识业务授权范围。业务方在更换检查或数据源时更新版本。会话固定创建时的身份，后续控制、分配、续租及监控提交重新核对授权。扫描器发现授权撤销或身份变化时将会话置为 Failed，保留停止和清理路径。

生成的 [实时推理数据面](model-streaming-data-plane.md) 在打开通道、接收帧、派发、完成和交付时调用 StreamSupervision.requireDelivery，核对所有者、授权、Running 状态、执行身份、租约与空闲时限。Worker 负责提供权威状态。

## 断流恢复

StreamPolicy.recoveryMode 在绑定时选择并随会话冻结。暂停后恢复沿用同一个仍然驻留的执行实例。输入断流时按下表处理。

| 策略 | 效果 |
| --- | --- |
| RESTART | 能力需允许重置。新输入代次重新初始化模型，禁止携带已恢复状态摘要 |
| RESUME | 能力需允许恢复，要求 NATIVE_STREAM。目录还会核对 supportsResume。缺少前一代次有效检查点时进入 RECOVERY_FAILED |
| FAIL | 断流后直接进入 Failed，原因为 SOURCE_DISCONNECTED |

StreamCheckpoint.recovery 可携带 StreamRecoveryCheckpoint，包含不带凭证的状态引用、摘要、模型版本、输入代次及已处理位置。模型状态留在 Provider 侧。恢复确认必须回传相同的 restoredStateDigest，并由唯一的 StreamRestorationVerifier 核实实际恢复结果。缺少适配器或校验失败时拒绝确认，无法在期限内完成则由扫描器终止会话。

## 超时与清理

StreamPolicy.timeouts 使用 StreamTimeoutPolicy。七个字段都按正整数秒配置。以服务端 UTC 状态进入时间计算期限，Created 使用 createdAt。

| 状态 | 时限字段 |
| --- | --- |
| Created、Allocating | allocationTimeoutSeconds |
| Ready | readyTimeoutSeconds |
| Starting、Pausing、Resuming、Stopping | controlTimeoutSeconds |
| Paused | pauseTimeoutSeconds |
| Reconnecting | reconnectTimeoutSeconds |
| Running | idleTimeoutSeconds，从进入运行状态和同一输入代次的最新 lastFrameAt 中取较晚者 |
| Stopped、Failed | cleanupTimeoutSeconds，下一次扫描即推进清理，超时后告警 |

工作端需在空闲期限内提交含 lastFrameAt 的运行窗口。会话和租约扫描默认间隔均为 5 秒，分别通过 medol.streaming.session-scan-ms 和 medol.streaming.lease-scan-ms 配置。会话扫描每页 100 条，投影只提供候选，会话决策重新加载权威状态并比对控制版本。会话终止后拒绝未完成的申请，已授予或活动的资源进入释放流程。Releasing 和 Expired 仍需物理释放或回收凭据。清理完成后才能将会话置为 Released。

升级时需同步更新能力、策略、手工绑定返回值、来源授权接口、资源预留验证器和工作端回执。已有事件需要补齐快照和时间信息后再重放。当前未接入 GPU 资源池、物理回收执行器或采集链路。
