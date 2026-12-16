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
- streamEpoch 从 1 开始，在请求恢复和开始重连时递增。数据面应立即丢弃旧代次的输入和结果。分配租约代次由后续资源模型管理。
- StreamingSessionList 提供控制所需状态与版本，StreamingSessionDetail 额外展示冻结的能力和策略。多用户部署应导入 data-access，才能按 identity.userId 启用行级查询隔离。控制命令独立核对创建者身份。
- 应用需提供唯一的 StreamingSourceAuthorizer 实现，核查用户、逻辑流、能力和输入格式。未配置或存在多个实现时拒绝新建。设备、患者和检查的授权关系由业务系统维护。

当前实现覆盖会话控制和资源申请意图。工作端确认通过内部命令提交，未生成公开 REST 接口或 Refine 操作。尚未接入资源分配器、超时扫描、实际模型连接或逐帧传输。没有工作端时，新会话会停在 Allocating。
