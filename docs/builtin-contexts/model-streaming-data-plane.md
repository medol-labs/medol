# 实时推理数据面（P2-D）

[会话与资源控制](model-streaming-inference.md)负责授权、绑定、会话状态和租约。Axon5 生成的 `StreamDataPlane` 在 Worker 进程内运行，首版支持 `PER_FRAME` 单帧预览。原始影像需要独立归档，预览会丢帧。

```text
Capture -> offer -> bounded queue -> StreamFrameChannel -> latest result -> take
                       |                    |                      |
                 admission policy      frozen route          displayed key
```

## 接入 Worker

1. 在会话进入 Running 并取得有效租约后，由受信 Worker 打开通道。每个实例对同一会话只允许一个活动通道。跨节点所有权由控制面保证。
2. Worker 实现 `StreamControlSource.current(sessionId)`，从本地一致视图提供当前会话、租约、能力目录、累计重连次数和集成所需的模型目录。授权撤销、租约变更或视图失去可信性时立即更新或返回 null。不要缓存启动快照作为永久授权，也不要逐帧回放事件。生成器未实现分布式状态同步。
3. 从认证上下文取得 caller。入口、派发、完成和读取时都会复核当前控制状态，空闲时也会周期检查。暂停、重连或失去授权后关闭旧通道，恢复时用新的执行身份重新打开。关闭通道会取消本地工作，资源释放仍须走控制面。

```kotlin
fun startPreview(
    plane: StreamDataPlane,
    sessionId: UUID,
    execution: StreamExecutionIdentity,
    caller: UUID,
    source: StreamControlSource
): StreamPreview = plane.open(sessionId, execution, caller, source)
```

### 帧接入与交付

`offer(StreamFrameEnvelope)` 接收原始帧标识、格式和字节。帧键包含会话、来源及授权范围、分配与流代次、严格递增的正序号、原始帧 ID、采集时刻和原始尺寸。采集端与 Worker 需要对时，未来时间戳无效。

| 返回值 | 生产者处理 |
| --- | --- |
| ACCEPTED | 已复制输入，可复用原缓冲。后续仍可能因过期或过载被丢弃。 |
| RETRY | 未消费，保留输入并等待容量。避免忙轮询。 |
| STALE / OUT_OF_ORDER | 跳过已过期或序号未递增的帧。 |
| CLOSED | 停止送帧。控制校验失败也可抛出异常并关闭通道。 |

等待队列按策略保留最新帧、淘汰最旧帧或返回 RETRY。派发同时受目标帧率、在途上限和连续性契约约束。无法满足连续性时报告 CONTINUITY_LOST。默认单帧和单结果各限 8 MiB，等待与在途输入共限 64 MiB，Provider 超时为 5 秒。这些限制不涵盖适配器内部内存。

查看器用 `available(caller)` 定位本地画面，再用 `take(caller, displayedKey)` 取走完全匹配的结果。单个结果槽可被更新覆盖，两次调用之间结果可能变化。每次绘制前检查 `result.visibleFor(displayedKey, now)`，换帧、过期、失权或断流时清除叠加。有效期从采集时刻算起。输出像素映射回原图的公式为 `(xx*x + xy*y + dx, yx*x + yy*y + dy)`，显示缩放由查看器处理。

## 冻结与短期保留（P2-E4）

仅预览时继续调用 `offer(input)`。需要保存时，由受信采集端调用 `offer(input, original)`，传入具有相同完整帧键的模型输入和原始帧。仅在模型输入本身就是原帧时才可传入同一对象两次。两份输入均计入等待和在途字节预算，Worker 只向 Provider 传递模型输入。

1. 查看器取得 `take(viewer, displayedKey)` 的结果时，Worker 才把该原帧与结果配对保留。查看器修改结果副本不影响保留内容。实时叠加仍须按原有效期清除。
2. 冻结时把显示画面的完整帧键传回对应 Worker。调用 `pin(viewer, displayedKey)`，仅匹配已交付的原帧和结果。返回 null 表示不可捕获，禁止改用最新画面。重复冻结同一保留项返回同一个 selectionId，截止时间不顺延。
3. 确认保存时由可信后端根据当前操作者、会话和 selectionId 解析原 pin，重新检查业务授权。调用 `stagePinned(viewer, pin, sink)`。实现 `StreamCaptureSink` 时按 selectionId 幂等写入受保护的临时存储，分别回读原始帧和结果计算 SHA-256，返回小写十六进制摘要、原帧键、选择标识和 stagingId。保留原始几何、格式、模型及来源证据。存储操作在预览锁外执行，调用方应使用有界任务队列。
4. Worker 先独立计算两份预期摘要，写入后核对回执并复查当前授权和保留期限。失败时禁止发布临时文件，适配器负责清理或核对孤立写入。仅在可信暂存已确认或用户取消后调用 `release(viewer, pin)`。单独调用 `readPinned` 只获得副本，不能证明已保存。

默认每条预览通道最多保留 32 对、合计 64 MiB。未冻结项从交付起最多保留 2 秒，可能因容量不足提前淘汰。冻结后最多保留 30 秒。活动冻结项不被新帧挤出，容量不足时继续预览但不保留新项。以上参数可通过 StreamBufferLimits 调整，不含在途输入、最新结果槽和适配器副本。

通道关闭、暂停、换代、授权失效或 Worker 进程退出都会使未暂存的选择失效。冻结时长独立于预览有效期。需要先冻结再暂停的应用应在关闭通道前完成可信暂存。selectionId 仅用于关联，不能代替鉴权。平台不提供持久化存储或浏览器接口。

## Provider 契约

独立部署时注册唯一匹配的 `StreamFrameProvider`。每个代次打开一个 `StreamFrameChannel`，submit 立即返回 future，close 停止未完成工作。集成 ModelIntegration 时按冻结的路由摘要和模型版本打开通道。NATIVE_STREAM 需另行实现 `NativeModelStreamAdapter`，不会自动降级。

内置 HTTP 路径支持 REPEATED_UNARY，输入输出均为 application/json。每个选中帧调用一次 INVOKE。callId 按 sessionId、allocationEpoch、streamEpoch 和 sequence 用连字符连接。以下为示例请求，input 和 output 的业务结构由模型约定。

```json
{
  "callId": "11111111-1111-4111-8111-111111111111-2-1-42",
  "operation": "segment", "sequence": 42, "capturedAt": "2026-12-16T10:00:00Z",
  "width": 640, "height": 480, "input": {"frame": "sample"},
  "model": "preview", "modelVersion": "v1"
}
```

响应必须回传同一 callId 和实际模型版本。geometry 描述输出尺寸和有限、可逆的仿射变换。HTTP 响应体上限为结果限制加 64 KiB，解码后另行检查 output 大小。

```json
{
  "callId": "11111111-1111-4111-8111-111111111111-2-1-42",
  "actualModelVersion": "v1", "output": {"points": [[20, 30]]},
  "geometry": {"width": 320, "height": 240, "xx": 2, "xy": 0, "dx": 0, "yx": 0, "yy": 2, "dy": 0}
}
```

## 统计与恢复

帧和预览结果不逐帧写入 Axon。Worker 按窗口提交统计和检查点，失败时发送会话失败命令。同类回执未完成时不累积命令，回执异常时关闭通道。延迟分位数取窗口最近 512 个样本，交付延迟截止 take，屏幕呈现延迟需另测。

检查点记录已接收、处理和交付的最高序号，不能据此认定之前每帧均已完成。RESUME 还要求 Provider 返回与代次、版本和处理序号匹配的恢复状态引用及摘要，否则跳过该检查点。

生成测试覆盖合成帧、背压、错序、过期、控制失效和本机 HTTP 往返。设备采集、GPU 服务、浏览器推送、业务固化和真实端到端延迟仍需单独验证。
