# 全局登录态交接说明（对话模块迁移用）

日期：2026-11-11
面向：负责【新对话 / 历史对话】模块的同事
背景：全局统一登录已上线（根布局挂载 `AuthProvider` + `AuthBoundary`），知识库页面（Task 6）已完成接入。对话页目前仍使用自己的 `DailySessionAuthProvider` + `DailySessionAuthGate`，需要迁移到全局登录态。本文档说明全局 API、与旧接口的映射关系和迁移步骤。

---

## 1. 现状与目标

| 模块 | 登录态来源 | 状态 |
| --- | --- | --- |
| 全局（登录页 / 侧栏 / 路由守卫） | `src/providers/auth-provider.tsx` 的 `useAuth()` | ✅ 已上线，挂在根布局 |
| 知识库页 | 全局 `useAuth()` + `useKbAuthBridge`（401 联动失效） | ✅ 已完成（Task 6） |
| 对话页 / 历史对话页 | 页面内自带 `DailySessionAuthProvider` + `DailySessionAuthGate` | ⬜ 待迁移（本文档） |

迁移目标：对话相关页面删掉自己的登录 Provider/Gate，改用全局 `useAuth()`；不再出现"应用内两套登录"。

## 2. 全局 `useAuth()` API

来源：`src/providers/auth-provider.tsx`（挂在 `src/app/layout.tsx`，全应用可直接使用，无需再包 Provider）。

```ts
const { status, user, errorMessage, identityGeneration,
        login, loginDemo, logout, retry, invalidate, getRequestHeaders } = useAuth();
```

### AuthStatus 五态

| status | 含义 | 对话页应表现 |
| --- | --- | --- |
| `checking` | 挂载/登录操作中，等待 DSI 会话探测 | 显示加载态 |
| `anonymous` | 无有效会话 | 不会发生——`AuthBoundary` 在根布局只渲染登录页，页面代码看不到这个状态 |
| `demo` | 演示态（基础会话，无 xiaozhi token） | **对话接口必 401**（见 §4 注意点 1），显示页内引导 |
| `authenticated` | 完整态（已验证 xiaozhi 会话） | 正常使用 |
| `error` | 服务不可达等可重试错误 | 由根布局登录页统一处理（带重试），页面一般看不到 |

### AuthUser

```ts
interface AuthUser {
  id: string;
  displayName: string;
  sessionExpiresAt?: string; // ISO 时间串，可能缺省
}
```

演示态下 `user` 为占位对象 `{ id: "demo", displayName: "演示模式" }`。

### 方法与字段

| 成员 | 说明 |
| --- | --- |
| `login(username, password)` | xiaozhi 账号登录；xiaozhi 不可达时会自动降级为 demo 态（不报错） |
| `loginDemo()` | 进入演示模式（`mode:"sms"` 建基础会话） |
| `logout()` | 注销并回到 `anonymous`（根布局自动切到登录页） |
| `retry()` | `error` 态下重试会话探测 |
| `invalidate()` | 本地宣告会话失效（如收到 401 后调用），回到登录页 |
| `identityGeneration` | 登录/退出/换身份时递增，用它做 `useEffect`/`useMemo` 依赖来重置会话、历史列表等本地状态 |
| `getRequestHeaders()` | 兼容旧接口，恒返回 `{}`——统一登录后浏览器靠 `dsi_app_session` HttpOnly Cookie 鉴权，前端不需要拼任何请求头 |

## 3. 与旧 `useDailySessionAuth` 的映射

| 旧（daily-session-auth-provider） | 新（全局 useAuth） | 备注 |
| --- | --- | --- |
| `status: "checking"` | 同 | |
| `status: "anonymous"` | 页面内不再出现 | 由根布局 `AuthBoundary` 拦截渲染登录页 |
| `status: "authenticated"` | 同 | |
| （无） | `status: "demo"` | **新增态，必须处理**，见 §4 |
| `status: "error"` | 同（但通常被根布局接管） | |
| `user: DailySessionUser` | `user: AuthUser` | 字段一致（id/displayName/sessionExpiresAt） |
| `login(u, p)` | `login(u, p)` | 页面内一般不再需要调用（登录页统一处理） |
| `logout()` | `logout()` | 侧栏已有退出按钮 |
| `retry()` | `retry()` | |
| `invalidate()` | `invalidate()` | 收到 401 时调用 |
| `identityGeneration` | 同 | |
| `DailySessionAuthProvider client={...}` | 删除 | 根布局已有 Provider；测试时可给 `AuthProvider` 传 `client` prop 注入替身（`GlobalAuthClient` 接口，见 `src/features/auth/global-auth-client.ts`） |
| `DailySessionAuthGate` | 删除或改为页内引导组件 | demo 态的提示建议参考 `src/components/knowledge/kb-auth-notice.tsx` |

## 4. 迁移步骤建议

1. `src/app/chat/page.tsx` / `src/app/history/page.tsx`：删除 `<DailySessionAuthProvider>` 与 `<DailySessionAuthGate>` 包裹，内部组件直接从全局 `useAuth()` 读状态。
2. 组件内（如 `daily-session-view.tsx`、`daily-session-history.tsx`）：把 `useDailySessionAuth()` 替换为 `useAuth()`，按 §3 映射改字段。
3. **新增 demo 态分支**：`status === "demo"` 时渲染引导卡片（文案参考知识库："当前为演示模式，登录后可使用对话"），不要发对话请求——后端 `requireVerifiedDsiSession` 会硬 401。
4. 对话请求的 401 处理：参考知识库的做法——`src/lib/kb-api.ts` 的 `setKbUnauthorizedHandler` + `src/features/knowledge/use-kb-auth-bridge.ts`（用 `statusRef` 保证只有 `authenticated` 态收到 401 才 `invalidate()`，避免挂载竞态）。对话传输层可复用同一模式。
5. 测试：原 `daily-session-auth-provider.test.tsx` / `daily-session-auth-gate.test.tsx` 的用例可平移到全局 Provider 的替身 client 写法（参考 `src/providers/auth-provider.test.tsx` 13 个用例、`src/app/knowledge/knowledge-page-auth.test.tsx`）。
6. 迁移完成后，`daily-session-auth-provider.tsx` / `daily-session-auth-gate.tsx` 若无人引用可删除（请自行确认无其他引用）。

## 5. 注意点

1. **demo 态对话必 401 是后端设计**：DSI 的对话链路（`/conversations`、`/agent`、`/sse`、`/tasks`）走 `requireVerifiedDsiSession`，要求会话同时持有 verifiedSubject + xiaozhi token；演示态基础会话没有 token。这是已确认的产品决策：演示模式不放行对话，页内引导即可，不要在前端绕过。
2. **不要新建第二套登录 UI**：登录页统一在根布局（`src/components/auth/login-page.tsx`），任何"未登录"状态都通过 `invalidate()` 回落到那里。
3. **请求必须带 Cookie**：fetch 加 `credentials: "same-origin"`（知识库侧已全量补齐，见 `src/lib/kb-api.ts`）。
4. **并发保护已内置**：全局 Provider 的 operation/abort/generation 机制与旧 Provider 一致，快速重复登录/退出不会产生竞态。
5. 全局 client 与旧 `daily-session-client` 的行为差异：`login` 不再做"kbUnavailable 时二次 xiaozhi-login 升级"，而是如实返回 demo 态；`xiaozhiUrl` 允许空串。详见 `global-auth-client.ts` 头部注释。

## 6. 相关文件索引

| 文件 | 作用 |
| --- | --- |
| `src/providers/auth-provider.tsx` | 全局 AuthProvider + useAuth |
| `src/features/auth/global-auth-client.ts` | 对接 DSI `/auth/*` 的客户端（Zod 校验） |
| `src/components/auth/auth-boundary.tsx` / `login-page.tsx` | 根布局守卫与登录页 |
| `src/lib/kb-api.ts` | 401 钩子 `setKbUnauthorizedHandler` 参考实现 |
| `src/features/knowledge/use-kb-auth-bridge.ts` | 页面级 401→invalidate 桥接参考 |
| `src/components/knowledge/kb-auth-notice.tsx` | demo 态引导卡片参考 |
| `docs/superpowers/plans/2026-11-10-unified-auth-frontend.md` | 整体实施计划（Task 7 即本迁移） |
