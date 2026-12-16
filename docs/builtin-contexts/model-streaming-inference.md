# 流式推理能力与绑定（ModelStreamingInference）

[内置模型](../../src/builtin-models/model-streaming-inference.medol) · [模型服务目录](model-integration.md) · [有限推理任务](model-inference.md)

```medol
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

当前范围为能力管理、绑定及校验。会话启动、资源租约、实时帧和结果交付将在后续阶段实现。
