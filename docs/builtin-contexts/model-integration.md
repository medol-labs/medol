# 模型服务接入（ModelIntegration）

[内置模块目录](README.md) · [内置模型](../../src/builtin-models/model-integration.medol) · [导出契约](../../src/lib/modelIntegration.ts) · [测试](../../src/lib/modelIntegration.test.ts)

**已支持导入、语义校验和 CodegenModel 导出。** 通用生成器可以生成目录命令、事件、状态、读模型、管理页面和端口接口。模型包含两个概念、七个命令切片、三个读模型、四个枚举和五个结构化值类型。

**Axon5 和 Refine 已支持目录接入。** Axon5 生成目录管理、健康探测、服务适配器及同部署的 AI 和推理桥接。Refine 在原绑定表单提供目录选项。部署默认禁止访问外部地址，使用前需配置允许访问的目标。只导入目录时可注册、发布、退役和探测服务。

## 职责与调用方向

业务系统通过生成在本地的客户端直连外部服务。两个上层模块可以独立使用同一个目录，也可以继续使用各自的部署配置。业务方按需求选择一条执行路径，避免同一次远端请求被两个模块分别提交。

```text
业务命令 → AiIntegration  → IntegratedAiExecutor        ┐
                                                       ├→ ModelIntegration → 外部模型或 Agent
推理任务 → ModelInference → IntegratedInferenceProvider ┘
```

| 归属 | 契约 | 决策与持久化 |
| --- | --- | --- |
| ModelIntegration | 远端名称、接口、协议、认证引用、可用动作和回执格式 | 发布服务和模型修订，解析路由，执行一次指定动作，归一化结果 |
| AiIntegration 与调用业务 | operation、using、instructions、成功结果 DTO 和 portOutput | 业务选择输入与完成事件，AI 适配层管理 invocationId、调用记录和结果应用去重 |
| ModelInference | operation、输入输出 JSON Schema、schemaDigest、绑定策略 | 冻结任务快照，按 attemptId 排队、观察、重试、取消和保存结果 |

接入层不存储上层业务任务，不生成业务完成事件，不自行轮询或决定重试。业务操作名、提示词、业务 Schema 和影像处理规则不进入服务目录。首版不建设代理网关，不涉及 Model Serving、模型训练或资源调度。

## 导入和部署

独立使用目录建模。

```medol
import model-integration as Models deploy Support
```

三个模块共用一个后端，显式声明允许使用目录的两个命令。

```medol
import model-integration as Models deploy Support
import ai-integration as BusinessAi deploy Support
import model-inference as Inference deploy Support

context Documents {
  value ExtractionRequest { documentRef: String }
  slice ExtractFields {
    port via BusinessAi "ExtractDocumentFields@v1" using extractionRequest
    command ExtractFields { taskId: UUID id extractionRequest: ExtractionRequest }
    event FieldsExtracted { taskId: UUID id documentNumber: String portOutput }
    specification "Extraction completes" { when ExtractFields then FieldsExtracted }
  }
}
deployment Support { includes Documents }

extend Models {
  provider aiOperation from Documents.ExtractFields {}
  provider inferenceBinding from ModelInference.DefineBinding {}
}
```

| 显式导入 | CodegenModel 导出 |
| --- | --- |
| 不含 ModelIntegration | 无 modelIntegration 字段。AI 与推理可独立或同时使用 |
| 仅 ModelIntegration | 目录上下文、值类型、三个读模型和部署信息 |
| ModelIntegration + AiIntegration | 本地业务命令对应的 ai.ports，不引入推理任务 |
| ModelIntegration + ModelInference | 同部署的 inference 绑定入口契约，不引入 AI 端口 |
| 三者同时导入 | 每个本地部署共用一个目录，两套上层契约各自独立 |

在 `modelIntegration.deployments` 中按 name 查找本地契约。省略 `extend Models` 时，导出所有同部署、已显式导入的可用接入点。声明任一 provider 后，仅导出列出的接入点。provider 的 source 必须是实际的 Context.Command，空花括号表示没有额外字段映射。重复、未知命令、普通 port 冒充 AI 端口、模块缺失及跨部署引用均会报错。导出可用接入点不会更改已有连接。

**按实际执行端判断部署。** 推理使用 ModelInference 所属后端，AI 使用声明 `port via` 的业务切片所属后端。仅将 AiIntegration 和目录都标为 Support，不能让其他后端的业务切片使用 Support 的目录。未显式指定 provider 的异地调用保留旧路径。首版不支持同时导入 tenant-management。

## 流式绑定导出（P2-B2）

同一部署导入 `model-integration` 和 `model-streaming-inference` 即可自动导出流式接入点。已有显式列表的项目需要把 `streamingBinding` 加到列表中，并保留仍需使用的其他入口。例如同一部署同时允许任务推理和流式推理时可以这样写。

```medol
import model-integration as Models deploy Support
import model-inference as Inference deploy Support
import model-streaming-inference as Streaming deploy Support

extend Models {
  provider inferenceBinding from ModelInference.DefineBinding {}
  provider streamingBinding from ModelStreamingInference.DefineStreamingBinding {}
}
```

`modelIntegration.deployments[].streaming` 只出现在允许接入的部署。独立使用流式模块时可采用手工 Provider。目录的 `snapshotType` 继续指向 ModelRouteSnapshot，流式入口有自己的 `snapshotType`。

| 导出字段 | 消费约定 |
| --- | --- |
| entry、command、event | DefineIntegratedStreamingBinding 是目录输入入口，复用 DefineStreamingBinding 和 StreamingBindingDefined |
| inputs | 调用方选择能力、已发布模型修订、绑定版本、执行模式、在途帧与批大小限制和默认策略 |
| fromCapability、fromRoute | 能力端口解析操作与契约摘要，目录解析 Provider、模型版本和预热要求 |
| serviceField、capabilitiesField | 同时检查服务的 streamingTransport 和模型的 streamingCapabilities |
| modes、warmupAction | REPEATED_UNARY 要求 supportsRepeatedUnary 和 Invoke，NATIVE_STREAM 要求 supportsNativeStreaming 和 Stream。需要预热时校验 Warmup |
| boundedByCapabilities、requiresActualVersion | 绑定不得超过模型声明的在途帧和批大小上限，并要求真实版本证据 |
| snapshotType、snapshotEvents | 在绑定定义事件上冻结 ModelStreamingRouteSnapshot |

本阶段的流式模块提供绑定定义及其 Draft 状态。能力目录、激活和会话生命周期尚待补齐。导出契约可供生成器读取，现有运行时尚未实现流式调用。

## Axon5 部署与调用

在执行业务命令的后端配置允许访问的基础地址。示例使用 Spring 配置，在对应部署的外部 application.yml 中提供。

```yaml
medol:
  model-integration:
    targets:
      scoring:
        urls: https://models.example.org/api,https://backup.example.org/api
        token: ${SCORING_TOKEN:}
      anonymous:
        urls: https://public-models.example.org
```

1. DefineModelServiceRevision 的 baseUrl 必须与一个允许地址完全相同，不带末尾斜线、查询、片段或用户信息。credentialRef 填 scoring 时使用该组的 Bearer token。无凭证服务省略引用，使用 anonymous 组。只给每个凭证授权可信的基础路径，生产环境使用 HTTPS。逗号分隔的地址独立授权，系统不会自动切换。配置生效后，历史调用也受新策略约束。
2. 选择 medol-http-v1 并登记动作。下例使用 POST 提交、观察和取消，使用 GET 检查健康状态。观察可按 attemptId 找回。发布服务后定义模型，指定远端名称、版本和支持的动作，按真实服务能力声明 supportsLookupByCallId、idempotentSubmit 和 reportsActualVersion，未覆盖动作时传空数组 endpointOverrides。最后发布模型。
3. AI 操作在 MEDOL_AI_OPERATIONS 中引用 modelRevisionId。推理在原绑定表单勾选 Use model directory，选择执行模式和模型修订，提交后仍须激活绑定。原 YAML、自定义 Provider 和 AI 直连配置可并存。

```json
[
  {"action":"SUBMIT","method":"POST","path":"/submit","requestTimeoutSeconds":30},
  {"action":"OBSERVE","method":"POST","path":"/observe","requestTimeoutSeconds":10},
  {"action":"CANCEL","method":"POST","path":"/cancel","requestTimeoutSeconds":10},
  {"action":"HEALTH","method":"GET","path":"/health","requestTimeoutSeconds":5}
]
```

MEDOL 模型中动作使用 Invoke、Submit 等名称。Axon5 HTTP 请求和响应中的动作、健康状态均采用大写枚举值，如 INVOKE、SUBMIT 和 HEALTHY。Refine 会自动转换。

HTTP 动作超时范围为 1 到 3600 秒。路径从 / 开始，仅允许安全的字面路径段和下文的占位符。客户端禁止重定向，Health 以 2xx 判定可达。GET 观察路径需包含 {callId} 或 {executionId}。协议适配器作为 Spring Bean 实现 modelintegration.runtime.ModelServiceAdapter，key 必须唯一。自定义协议可声明支持的 aiKinds 或通用 JSON 推理能力 inferenceJson。固定格式协议应通过适配器转换成通用契约后再开启此能力。

medol-http-v1 推理请求在原推理 JSON 上增加 model，取 remoteModelName。所有回执必须返回对应 attemptId，完成时提供 actualVersion 和 output。AI 路径使用 invocationId、operation、input，直接调用另传 instructions，观察时传 executionId。AI 首次回执需返回 invocationId，观察需返回原 executionId。外部 Agent 路径由目录配置，提交可用 /executions，观察可用 /executions/{executionId}。OpenAI 兼容协议填写完整的动作相对路径，例如 /v1/chat/completions。

## 领域建模

先建两个有生命周期的概念。每条记录代表一个不可变修订，逻辑服务和逻辑模型分别用稳定编码分组。接口配置随修订发布，避免单独改一个 URL 让已创建的任务改变去向。

### ModelServiceRevision 服务修订

| 字段 | 类型 | 约束 |
| --- | --- | --- |
| serviceRevisionId | UUID | 系统生成，事件主标识 |
| serviceKey、serviceName | String | 稳定服务编码、显示名 |
| serviceRevision | Long | 正整数，和 serviceKey 组合唯一 |
| adapterKey | String | 选择已安装且版本化的协议适配器，如 medol-http-v1 |
| baseUrl | String | 经部署出站策略校验的基础地址 |
| credentialRef | String? | 受控凭证别名，只引用部署方允许的凭证 |
| endpoints | ModelEndpoint[] | 服务级动作默认值，按 action 唯一 |
| streamingTransport | ModelStreamingTransport? | 可选的流式协议、连接约束和服务共享容量 |
| configDigest | String | 由端口计算的规范化非密配置摘要，不含密钥值 |

### RemoteModelRevision 远端模型修订

| 字段 | 类型 | 约束 |
| --- | --- | --- |
| modelRevisionId | UUID | 系统生成，是目录绑定的选择值 |
| modelKey、revision | String、Long | 逻辑模型编码和正整数修订，组合唯一 |
| serviceRevisionId | UUID | 固定引用一个服务修订 |
| remoteModelName、modelVersion | String | 远端选择参数和登记版本，实际执行版本需从回执独立取得 |
| supportedActions | 枚举列表 | 适配器与已配置接口共同支持的动作子集 |
| supportsLookupByCallId、idempotentSubmit、reportsActualVersion | Boolean | 按调用标识找回、同键提交幂等和返回实际版本的独立能力 |
| endpointOverrides | ModelEndpoint[] | 可选，按动作整体替换服务默认值 |
| streamingCapabilities | ModelStreamingCapabilities? | 可选的模型流式执行能力和输入输出限制 |
| routeDigest | String | 端口计算，覆盖服务配置摘要、模型定义、适配器版本、能力声明和最终动作配置 |

模型版本和接入修订分别计数。仅地址变化时可保留 modelVersion，仍需创建新服务修订和引用它的新模型修订。允许多个已发布修订并存。外部 Agent 通过协议适配器接入时，remoteModelName 表示远端执行目标，版本指目标配置版本，不推断其内部使用的模型版本。

同一个模型可处理多个业务契约，也可以兼有直接调用和异步提交能力。模型只声明可用动作。上层绑定选择执行方式，并负责验证自己的输入输出契约。routeDigest 标识调用目标和协议配置，不能代替业务契约摘要。

### 流式推理能力（P2-B1）

目前仅完成 MEDOL 领域声明和结构化值导出。现有 HTTP 运行时仍使用 Invoke 或 Submit。流式 Provider 的运行时绑定、协议适配、摘要计算和运行时校验由后续生成器实现。暂勿用现有运行时发布流式配置。

服务修订的 `streamingTransport` 声明协议和上限。模型修订的 `streamingCapabilities` 声明该模型支持的模式和数据格式。两个字段都要提供才能启用流式推理。省略时保留普通调用原有的摘要规则。单凭 Invoke 不能推断支持持续推理。

| 归属 | 字段 | 约束 |
| --- | --- | --- |
| 服务 | transportProtocol | HTTP、GRPC 或 WEBSOCKET，需适配器支持 |
| 服务 | nativeStreamPath、warmupPath | 可选的相对路径，分别对应 Stream 和 Warmup，沿用出站目标和凭证范围限制 |
| 服务 | connectionTimeoutSeconds、maxConcurrentStreams | 正整数，分别表示建连超时和服务共享并发流上限 |
| 模型 | supportsRepeatedUnary、supportsNativeStreaming | 至少选择一种。重复单次调用需要已解析的 Invoke，原生流需要 Stream 和 nativeStreamPath |
| 模型 | supportsCancellation、supportsResume、supportsStatefulInference | 分别声明可取消、可恢复和有状态推理能力。恢复要求原生流支持 |
| 模型 | maxInFlightFrames、maxBatchSize | 每个流的在途帧上限和每次调用的批大小上限，均为正整数 |
| 模型 | inputFormats、outputFormats | 非空格式集合，标识符由适配器校验，禁止空白和重复 |
| 模型 | warmupRequired | 需要预热时必须具备 Warmup 动作及 warmupPath |

例如，已有 HTTP 模型可以沿用 Invoke 路径，声明 HTTP 传输并只开启 supportsRepeatedUnary。纯原生流服务可使用空的 HTTP 端点列表，配置原生流路径并声明 Stream。Stream 和 Warmup 不放入 ModelEndpoint 或 endpointOverrides，避免为非 HTTP 协议指定 GET 或 POST。

完整传输配置参与 configDigest，规范化后的模型能力与 configDigest 共同参与 routeDigest。发布时复核服务状态和适配器能力。定义、发布和退役事件均保留原始声明，两个目录视图按事件投影。

流式消费者使用独立的 `ModelStreamingRouteSnapshot` 固定服务和模型修订、模型版本、适配器、路由摘要、协议、并发上限、模型能力、版本回报能力和所选动作。快照中不保存地址、路径和凭证。帧率、丢帧策略、会话状态与实际资源租约由上层管理。

### ModelRouteSnapshot 路由快照

结构化值类型包含 serviceRevisionId、modelRevisionId、routeDigest、adapterKey、modelVersion、supportedActions、supportsLookupByCallId、idempotentSubmit、reportsActualVersion 和 submissionAction。前九项来自不可变的修订，最后一项由消费端选择。快照不含基础地址、凭证引用、密钥、指令或业务契约。Axon5 将该快照写入 AI 调用记录及推理绑定和任务事件。

### ModelEndpoint 接口值

| 字段 | 含义 |
| --- | --- |
| action | Invoke、Submit、Observe、Cancel、Health，按动作唯一 |
| method | HTTP 首版支持 GET、POST。Invoke、Submit 和 Cancel 使用 POST |
| path | 相对路径，可使用适配器声明的 {executionId}、{callId}、{remoteModelName} 等占位符 |
| requestTimeoutSeconds | 正整数，单次请求等待上限，由调用方按剩余期限进一步收紧 |

先解析服务默认值，再合并模型覆盖值。现有 HTTP 运行时要求每个模型修订至少支持 Invoke 或 Submit。Observe、Cancel 和 Health 按协议声明。仅能用 executionId 查询的服务不能声明 supportsLookupByCallId。GET 参数由适配器编码。首版每个服务修订一个基础地址，跨主机动作由受控自定义适配器处理。配置只表达地址、路径和方法，复杂鉴权、消息构造和响应映射由版本化适配器负责。

| 内置或扩展的 adapterKey | 动作及协议 | 适用边界 |
| --- | --- | --- |
| medol-http-v1 | Invoke、Submit、Observe、Cancel、Health，沿用 [现有 JSON 协议](model-inference.md#axon5-运行配置) | Submit 允许直接返回结果，也可先受理。callId 映射为 attemptId |
| openai-chat-completions-v1 | Invoke，构造 messages 和 response_format，解析 choices 和 finish_reason | 由 AI 操作提供指令。只有能核实实际版本并通过契约校验的适配器才可用于推理绑定 |
| external-agent-v1 | Submit 与 Observe，对接现有 /executions 和 /executions/{executionId} | callId 映射为 invocationId，业务指定 operation，无须配置模型提示词 |
| 自定义版本化键 | 由已安装的 ModelServiceAdapter 声明动作和限制 | 发布时须唯一匹配，禁止目录上传可执行脚本 |

### 统一调用与回执

调用方传入受信任的冻结路由、调用来源、callId、action、可选 executionId、动作所需的输入及超时时间。AI 使用原 invocationId，推理使用本次 attemptId。接入层按来源区分标识空间，远端关联键沿用对应协议。凭证在发送前解析，不能由业务请求覆盖。Invoke 表示一次直接返回结果的调用，Submit 表示允许返回远端句柄的提交，二者不能互相自动重发。

| 接入层归一化结果 | AiIntegration | ModelInference |
| --- | --- | --- |
| Completed，携带 output 和可用的 actualVersion | 严格解码成功 DTO，通过后才追加业务事件 | 验证实际版本、冻结 Schema 和摘要，成功后完成 |
| Accepted 或 Running，携带 executionId，进度可选 | 保存句柄并返回 pending，等同一业务命令恢复观察 | 记录受理或进度，交给现有队列继续观察 |
| Rejected 或 Failed | 返回明确的业务调用失败，不追加成功事件 | 按失败原因决定是否允许重试。明确拒绝取消时恢复 Running |
| Cancelled | 首版 AI 业务端口不公开取消操作 | 仅在取消流程中确认取消 |
| NotSent | 记录可确认未发送的原因，允许上层明确恢复 | 按本地配置或期限错误处理 |
| Unknown | 保留 unknown 或原有在途记录，不重复提交 | 提交或取消进入相应未知态，普通观察失败保留状态并退避 |

只在能证明请求未发出时返回 NotSent。网络中断、无法核对的回执或远端状态不明都不能据此判定可重试。是否支持按 callId 找回和是否允许幂等提交分别判断。适配器不得用目录登记版本填补回执缺失的实际版本。

## 命令、事件和状态

下表对应内置模型的命令切片。两类修订均以 Draft 开始，发布后配置不可修改。修改时新建修订，不删除历史。

| 命令 | 事件 | 允许的状态变化 |
| --- | --- | --- |
| DefineModelServiceRevision | ModelServiceRevisionDefined | Initial → Draft |
| PublishModelServiceRevision | ModelServiceRevisionPublished | Draft → Published |
| RetireModelServiceRevision | ModelServiceRevisionRetired | Published → Retired |
| DefineRemoteModelRevision | RemoteModelRevisionDefined | Initial → Draft |
| PublishRemoteModelRevision | RemoteModelRevisionPublished | Draft → Published |
| RetireRemoteModelRevision | RemoteModelRevisionRetired | Published → Retired |
| CheckModelServiceHealth | ModelServiceHealthChecked | 不改变发布状态，记录检查时间、状态、耗时和脱敏错误码 |

建模表达了状态、唯一性、基础断言、选择条件、快照字段及端口输出。Axon5 运行时还负责以下检查。

- 定义服务时校验地址、凭证引用、适配器和动作。定义模型时管理员只选择 serviceRevisionId，服务编码、服务修订、适配器和配置摘要由可信状态派生。定义事件保留完整的非密快照。
- 发布模型时重新核对服务已发布、动作完整、参数合法、摘要匹配。检查与发布需防止并发停用。目录列表仅用于选择，不能替代命令侧检查。
- 退役任一修订即停止新绑定、新 AI 调用和新任务。已登记调用可继续核对，已建任务可按原策略执行、观察、取消及重试。部署方紧急禁用地址或撤销凭证时立即阻断外呼，即使旧任务已冻结也不允许绕过。禁止自动改投其他地址。
- 健康探测只访问声明的 Health 动作，缺少时显示 Unknown。健康变化不隐式切换绑定。首版按需探测，可由 Scheduling 触发。重放只恢复记录，不重新探测。
- 管理命令仅向授权管理员开放。服务端校验目标主机、端口、路径和凭证适用范围，限制重定向，路径参数逐段编码。业务命令不接收 URL、密钥或自定义认证头。凭证按调用时的引用解析，允许同一授权范围内轮换。

### 查询视图

| 读模型 | 主键 | 展示与操作 |
| --- | --- | --- |
| ModelServiceCatalog | serviceRevisionId | 按 serviceKey 分组，展示修订、协议、发布状态，提供发布、退役、健康检查 |
| RemoteModelCatalog | modelRevisionId | 模型版本、所属服务修订、协议能力、可用动作、路由摘要、两层发布状态 |
| ModelServiceHealth | serviceRevisionId | 最后一次探测时间、结果、耗时、错误码，旧探测不能覆盖新结果 |

实际绑定时需再按 serviceRevisionId 核对服务发布状态。绑定表单中的模型选择器只返回已发布且所属服务也已发布的修订，按操作所需协议、动作、找回与版本能力筛选。普通调用者无需读取基础地址、接口详情或凭证引用。

## 与 AiIntegration 衔接

CodegenModel 的 ai.ports 从原 aiPort 读取操作、输入、标识和完成事件，并增加业务上下文和命令名。ai.actions 将 model 对应到 Invoke，externalAgent 对应到 Submit 和 Observe。Axon5 仅为匹配的业务命令注入本地执行器。

### 保留业务绑定

现有 `port via BusinessAi "ExtractDocumentFields@v1" using extractionRequest`、结果 DTO、portOutput 和 specification 保持原义。首版沿用 MEDOL_AI_OPERATIONS 维护 AI 操作，不增加独立的 AI 操作管理聚合。每个操作在原有 endpoint/tokenEnv 直连配置与目录配置之间二选一。

以下为 MEDOL_AI_OPERATIONS 配置示例。两个操作可共享同一远端模型修订，各自维护指令和成功 DTO。

```json
{
  "ExtractDocumentFields@v1": {
    "kind": "model",
    "modelRevisionId": "d2f0a018-261c-463d-b789-579350f0ab25",
    "instructions": "Extract the requested fields as a JSON object."
  },
  "GenerateSummary@v1": {
    "kind": "model",
    "modelRevisionId": "d2f0a018-261c-463d-b789-579350f0ab25",
    "instructions": "Return a JSON object with a summary field."
  },
  "ReviewDocument@v1": {
    "kind": "externalAgent",
    "modelRevisionId": "328759dd-5e96-4474-bab8-f7500a902b3e"
  }
}
```

- 目录模式由 modelRevisionId 显式选用。拒绝同时填写 endpoint、tokenEnv 或 model 等旧连接字段。kind=model 要求指令和支持结构化结果的 Invoke 适配器。kind=externalAgent 要求 Submit、Observe 及远端执行关联能力。
- 启动时检查配置结构和本地桥接能力。新调用前核对目录发布状态和协议能力。目录暂时不可用时拒绝新外呼，已保存的结果仍可按原契约读取。旧配置继续使用现有校验规则和调用路径。
- 适配器承接 HTTP 和协议封装。AiIntegration 决定 operation、输入、指令和成功条件。只传 using 指定的业务字段，不能把整个 command 当作模型输入。

### 业务调用与恢复

1. 先以 invocationId 查询现有 medol_ai_invocation 记录，沿用 operation 和规范化输入的指纹。同 ID 不同输入拒绝。已完成时复用保存的结果，不重新解析当前路由。
2. 首次占用调用标识时，在外呼前一起保存路由来源、serviceRevisionId、modelRevisionId、routeDigest、选定动作、操作配置摘要与结果契约版本。并发请求仅占用成功者发送。以首次调用读取的 Axon 目录状态判断是否可用。调用占用使用独立提交的数据库连接，和 Axon 退役事件不在同一事务中。已通过检查的并发调用可能在退役后发出。需要紧急阻断时撤销部署目标或凭证。调用记录不保存令牌。
3. IntegratedAiExecutor 把模型调用映射到 Invoke，把外部 Agent 映射到 Submit。远端受理时保存 executionId，同一命令再次到达时用原路由 Observe，不创建 InferenceTask，不启动后台轮询。首次调用结果不明且没有句柄时保留 unknown，交由人工核对。AI 端不自动按调用标识找回。
4. 恢复期间不得使用新路由或新指令重新提交旧调用。需要重建请求但原操作配置已无法匹配时停止并提示核对。旧版记录缺少目录快照时沿用旧恢复条件，不把远端句柄移交给新地址。
5. Completed 先通过现有严格 DTO 解码。调用记录用于防止重复外呼，AiInvocationApplied 与业务完成事件在同一次 Axon 追加中提交，防止重复应用。pending、unknown、解码失败和明确失败都不得追加业务成功事件。

## 与 ModelInference 衔接

### HTTP 入口

与原绑定共用 define_binding:execute 权限。GET `/inferencebinding/models?mode=ASYNC` 返回符合条件的 id、label 和 lookup。POST `/inferencebinding/defineintegratedbinding` 仅接受下列六项，响应包含系统生成的 bindingId。调用时仍需通过原接口激活该绑定。

```json
{
  "capabilityId": "188f9d3c-a3c3-47a2-9780-cb6e02cb553a",
  "modelRevisionId": "d2f0a018-261c-463d-b789-579350f0ab25",
  "revision": 1,
  "executionMode": "ASYNC",
  "timeoutSeconds": 60,
  "maxAttempts": 2
}
```

### 绑定

导出的 inference.entry 为 DefineIntegratedBinding，作为现有 DefineBinding 决策的第二种输入形式。inference.inputs 限定管理员输入，fromCapability 和 fromRoute 列出其余参数来源。snapshotEvents 指定需要冻结路由的事件。Axon5 复用 DefineBinding 决策、唯一性预留和原有授权。

| 来源 | 字段 |
| --- | --- |
| 管理员提交 | capabilityId、modelRevisionId、revision、executionMode、timeoutSeconds、maxAttempts |
| InferenceCapability 权威状态 | operation、schemaDigest |
| RemoteModelRevision 和 ModelServiceRevision | serviceRevisionId、modelRevisionId、routeDigest、modelVersion、supportedActions、supportsLookupByCallId、idempotentSubmit、reportsActualVersion |
| 系统生成 | bindingId、兼容原字段的 providerKey（mi_ 加无连字符的 modelRevisionId），按所选模式和动作派生的 supportsCancellation |

组合模式增加可空的目录快照字段，旧事件缺省为空。以 modelRevisionId 是否存在区分来源，不按 providerKey 前缀猜测。目录模式拒绝客户端覆盖派生值。推理队列在写入发送意图前检查路由，无法解析时以 MODEL_ROUTE_CONFIGURATION 失败。发送后的异常按未知结果处理。现有 YAML 键及自定义 Provider 保持原语义。

- SYNC 优先选 Invoke，协议明确支持同步完成时也可选 Submit。ASYNC 要求 Submit 和 Observe。首版仅对可进入 Running 且支持 Cancel 的绑定启用取消。选定的提交动作固定到绑定和任务快照。
- 推理适配器必须能核对 attemptId 关联及实际执行版本。ASYNC 要求可在尚无 executionId 时按 attemptId 找回，SYNC 若无此能力则在 Refine 选择模型时提示未知提交需人工核对，禁止自动重发。
- 绑定端口使用 InferenceCapability 的输入输出定义检查适配器能否承载该契约。固定格式的适配器按其支持的格式校验，通用 JSON 适配器仍由推理运行时逐次校验输入输出。无法证明格式兼容时拒绝绑定。schemaDigest 始终来自推理能力。激活时再次校验修订发布状态、动作、契约兼容性和唯一活动绑定。

### 请求与执行

1. CreateInferenceTask 保持 requestId、operation、inputJson 三个业务输入。先按可信 callerScope 和 requestId 查重，同输入返回原 taskId，即使旧路由已经退役。冲突请求拒绝。
2. 新请求在同一决策边界检查能力、绑定、模型修订及服务修订。按固定 ID 和摘要解析，禁止按名称查最新版本。与退役并发时由提交顺序确定结果。
3. BindingDefined、BindingActivated、BindingDisabled、InferenceTaskCreated 和需要独立消费的 InferenceCompleted 携带目录快照。尝试和重试从任务状态读取同一快照，不接受调用方重选。重放所需的完整配置由接入上下文的历史修订保留。
4. 保留现有队列、租约、观察、回执校验与状态命令。扩展 InferenceCall 传递可空的目录快照。无快照时沿用当前 supports(providerKey) 的唯一匹配。有快照时直接选择目录适配器，禁止回落到 YAML 或其他 Provider。
5. 目录适配器按 modelRevisionId 和 serviceRevisionId 取不可变配置，核对 routeDigest 和部署禁用策略，解析凭证与动作，调用对应的 ModelServiceAdapter。历史修订缺失或摘要不符时停止外呼并报告配置错误。
6. 回执归一化后交还 InferenceWorker 处理。提交超时进入 SubmitUnknown，取消超时进入 CancelUnknown，观察失败退避。明确失败才允许按业务策略发起新尝试。响应必须核对尝试关联和实际版本，禁止用期望版本伪造远端回执。

## 运行接口与生成器分工

| 接口或位置 | 责任 |
| --- | --- |
| ModelRouteResolver.resolve | 按上层要求校验已发布修订并返回非密快照，供新绑定、新任务或首次 AI 调用使用 |
| ModelRouteResolver.frozen | 按冻结标识和摘要找回历史路由，重新检查部署禁用策略 |
| ModelServiceAdapter | 按 adapterKey 唯一匹配，声明支持的动作，按协议执行 invoke、submit、observe、cancel 或 health |
| IntegratedAiExecutor | 仅在 AI 业务执行端与目录同部署时生成，复用 AiIntegrationAdapter 的调用记录和成功结果解码 |
| IntegratedInferenceProvider | 仅在组合导入时生成，连接 InferenceProvider 与接入客户端，不维护队列 |
| MEDOL 导出与校验 | 已注册内置模型，导出显式导入、组合契约及部署关系，校验组合依赖 |
| Axon5 | 生成目录命令、事件状态、查询、适配器和配置扩展点。沿用现有模型推理运行时 |
| Refine | 生成目录管理页面和绑定选择器，隐藏派生字段及内部调用入口 |

独立接入客户端使用自己的中性调用类型，包含调用标识、模型修订、动作、输入或远端句柄。两个桥接器分别映射 invocationId 和 attemptId。现有 HTTP 实现可提取公共传输逻辑，独立导入任何一方都不引用未生成的类。跨上下文解析复用 MEDOL 的导入和端口机制。组合入口与旧入口共用事件和生命周期。

### 兼容与迁移

先注册并发布目录修订，再逐个切换 AI 操作或新建推理绑定。不得批量改写历史事件或按服务名称猜测旧路由。旧 AI 调用记录通过可选扩展字段兼容，旧推理事件按空目录快照读取。保留历史路由和适配器版本直至在途调用与任务完成。回滚只改变新请求的选择，已冻结记录仍走原路径。移除模块前先核对未完成记录和历史配置依赖。

## 验证

在 medol 目录运行 `npm run test:builtin`。测试覆盖三模块的八种导入组合、文档示例、端口与字段来源、生命周期、同部署筛选、显式关联和错误诊断。用 `node --import tsx src/lib/fieldLineageCli.ts source.medol` 检查项目字段来源。在 es-code-generator/.generator 运行 `node --test axon5/app/test/model-integration.test.js` 验证导入组合和命令接线。生成的 Axon5 项目可用 `./mvnw -Dtest=ModelDirectoryTest test` 启动本地 HTTP 模拟服务，验证摘要、策略、凭证轮换及已选桥接器。仅组合目录与推理时，InferenceFlowTest 还覆盖从注册到结果投影的 Spring 流程。下表为验收清单。

## 切换示例与验收

同一语言模型修订可服务文档提取和摘要生成。替换摘要模型时只更新 GenerateSummary@v1 的目录引用，文档提取继续使用旧模型。若同一模型还要用于推理任务，必须另建 InferenceBinding，并通过该能力的契约和实际版本检查，不能沿用 AI 操作的结果 DTO。

服务 imaging 第 1 版提供两个模型 CT 和 Ultrasound，各有自己的 remoteModelName 和提交路径。CT 的推理操作绑定模型修订 A，超声操作绑定 B。CT 迁往另一个地址时创建新服务修订及模型修订 C。停用 CT 原绑定再激活 C，切换空窗拒绝新 CT 请求。已受理的 CT 任务继续用 A 查询和取消，超声继续使用 B。只有确认 B 不再接收新请求时才退役其共享服务修订。

| 验收场景 | 预期 |
| --- | --- |
| 三个模块的八种导入组合 | 分别生成并编译，无悬空引用或隐式依赖，三者同部署时只生成一套目录 |
| AI 业务切片和目录分部署 | 明确拒绝目录引用，旧直连操作仍可独立使用 |
| 同模型多业务操作、不同 DTO | 仅发送各自选定输入，指令独立，输出错形不追加成功事件 |
| Agent 受理后修改配置，再次提交原命令 | 仅在原路由观察，一次业务完成，不生成推理任务 |
| AI 与推理同时使用同一修订 | 调用标识、权限、记录和恢复互不干扰。缺少版本证明时拒绝推理绑定 |
| Invoke 单动作服务、只支持按 executionId 查询的异步服务 | 可按各自能力接入 AI，禁止不满足找回条件的异步推理绑定 |
| 同服务多模型、同模型多版本 | 远端名称、动作路径和预期版本准确，无法串用回执 |
| 绑定配置不兼容、未发布或退役先于新请求提交 | 拒绝新绑定或新请求，不产生远端调用 |
| 地址切换后重复请求、历史重试和取消 | 原任务 ID、原路由与契约保持不变，新任务使用新绑定 |
| 未知提交、超时、旧尝试回执、重放 | 不盲目重发，不覆盖新尝试，不重复调用 |
| 凭证轮换、紧急禁用、配置被篡改 | 正常轮换可继续，禁用和摘要不符阻止调用，事件与日志无密钥 |
| 旧 MEDOL_AI_OPERATIONS、YAML 绑定、调用记录和旧事件 | 保持原调用路径，显式新建目录绑定后才切换 |
