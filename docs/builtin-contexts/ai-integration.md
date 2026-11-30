# 业务 AI 集成

`ai-integration` 是业务到 AI 的调用边界，与面向用户的 `agent-assistance` 独立。使用 Axon5 生成目标：

```medol
import ai-integration as BusinessAi deploy Support

context Documents {
  value ExtractionRequest { documentRef: String }
  slice ExtractFields {
    port via BusinessAi "ExtractDocumentFields@v1" using extractionRequest
    command ExtractFields {
      taskId: UUID id
      extractionRequest: ExtractionRequest
    }
    event FieldsExtracted {
      taskId: UUID id
      documentNumber: String portOutput
    }
    specification "Extraction completes" {
      when ExtractFields
      then FieldsExtracted
    }
  }
}
```

- `via` 引用导入名或别名；不使用 `extend/provider`。在应用按 deployment 划分时，实际调用由业务 slice 所属服务发起，而不是转发给 Support 的业务控制器。
- `using` 选择唯一要发送的必填命令字段，不发送整个 command。绑定要求一个独立的必填 UUID 或 String 主标识；每次独立 AI 调用使用不同的任务 ID，同一调用重投保持同一个任务 ID。
- AI 输出直接匹配生成的成功结果 DTO。标记 `portOutput` 表明相应业务字段来自调用结果；需要字段转换时继续用普通 `port` 并复用共享 adapter。
- 模型校验命令字段与本地绑定；外部能力是否存在以及能否提供同形输出，由部署所选服务与结果校验保证。模型不指定直接调用模型还是委托 Agent。
- 用现有 `specification` 的 `when Command then Event` 明确选定一个完成事件，不从名称推断成败。多事件结果需要普通 `port` 和显式业务实现；`then error` 和 `then reject` 不意味着应生成失败事件。
- 受理或结果未知会正常返回 `pending` / `unknown`，不追加完成事件、不让 automation 因此失败。调用方可以用相同命令 ID 和输入显式恢复观察，不隐式轮询。成功时，去重标记和业务事件在同一个 Axon 事件追加中提交。

生成的 Axon5 后端在同一 Kotlin 进程中执行调用。通过 `MEDOL_AI_OPERATIONS` 为能力选择模型或外部 Agent，并配置相应的上游凭证。调用记录和远端任务 ID 保存在业务后端数据库中；需应用生成的 Flyway 迁移。不启用独立执行服务，也不通过聊天接口。当前自动绑定不支持租户模式；不应将服务凭证当成逐用户或逐租户授权。
