import { useEffect, useRef, useState } from "react";
import { Check, Minus } from "lucide-react";
import { useAuth, usePermission } from "@/providers/auth-provider";
import {
  AdminError,
  roleLabels,
  updateRoles,
  type Account,
  type RoleDefinition,
} from "./admin-client";
import { AdminDialog } from "./admin-dialog";
import { RolePicker, useRoleDirectory } from "./role-picker";
import styles from "./users.module.css";
import ui from "./roles.module.css";

// Labels only. The server directory is authoritative for membership and grants.
const labels = new Map([
  ["conversation.use", "使用对话"],
  ["assistant.use", "使用助手"],
  ["skill.use", "使用 Skill"],
  ["skill.create", "创建 Skill"],
  ["skill.review", "审核 Skill"],
  ["skill.publish", "发布 Skill"],
  ["mcp.use", "使用 MCP"],
  ["mcp.manage", "管理 MCP"],
  ["kb.manage", "管理知识库"],
  ["hr.use", "使用 HR 助手"],
  ["hr.export", "导出 HR 结果"],
  ["user.manage", "管理用户"],
  ["role.assign", "分配角色"],
]);
function permissions(roles: RoleDefinition[], ids: readonly string[]) {
  const entries = new Set(
    roles.filter((r) => ids.includes(r.id)).flatMap((r) => r.permissions),
  );
  return [...labels.keys()]
    .filter((key) => entries.has(key))
    .concat([...entries].filter((key) => !labels.has(key)).sort());
}

export function RolesPanel() {
  const { user, identityGeneration } = useAuth();
  const { can } = usePermission();
  const [revision, setRevision] = useState(0);
  if (user?.authMode !== "database" || !can("role.assign")) return null;
  return (
    <Matrix
      key={identityGeneration + "-" + revision}
      retry={() => setRevision((x) => x + 1)}
    />
  );
}
function Matrix({ retry }: { retry: () => void }) {
  const { roles, error } = useRoleDirectory();
  return (
    <div className={styles.panel}>
      <header className={styles.bar}>
        <h2>权限矩阵</h2>
        <span className={ui.readonly}>只读</span>
      </header>
      <p className={ui.caption}>
        仅显示你可分配的角色。多角色权限合并生效，数据范围和功能开关仍受限制。
      </p>
      {error ? (
        <div role="alert" className={styles.error}>
          {error}{" "}
          <button type="button" onClick={retry}>
            重试
          </button>
        </div>
      ) : !roles ? (
        <p role="status">正在加载权限…</p>
      ) : !roles.length ? (
        <p>暂无可分配的角色</p>
      ) : (
        <div className={ui.scroll}>
          <table aria-label="角色权限矩阵" className={ui.matrix}>
            <thead>
              <tr>
                <th scope="col">权限</th>
                {roles.map((r) => (
                  <th key={r.id} scope="col">
                    {roleLabels[r.id]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {permissions(
                roles,
                roles.map((r) => r.id),
              ).map((key) => (
                <tr key={key}>
                  <th title={key} scope="row">
                    {labels.get(key) ?? key}
                  </th>
                  {roles.map((r) => {
                    const granted = r.permissions.includes(key);
                    return (
                      <td key={r.id}>
                        {granted ? (
                          <Check
                            aria-hidden="true"
                            size={16}
                            strokeWidth={2.5}
                          />
                        ) : (
                          <Minus
                            className={ui.missing}
                            aria-hidden="true"
                            size={14}
                          />
                        )}
                        <span className="sr-only">{granted ? "有" : "无"}</span>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Delta({ label, items }: { label: string; items: string[] }) {
  return (
    <div role="group" aria-label={label}>
      <span>{label}</span>
      <div>
        {items.length
          ? items.map((id) => <span key={id}>{labels.get(id) ?? id}</span>)
          : "无"}
      </div>
    </div>
  );
}

export function EditRolesDialog({
  target,
  onCancel,
  onFinish,
}: {
  target: Account;
  onCancel: () => void;
  onFinish: (notice: { text: string; error?: boolean }) => void;
}) {
  const { roles, error } = useRoleDirectory();
  const { recheckSession } = useAuth();
  const [selected, setSelected] = useState(target.roles);
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const blocked =
    roles && target.roles.some((id) => !roles.some((role) => role.id === id));
  const next = (roles ?? [])
    .map((r) => r.id)
    .filter((id) => selected.includes(id));
  const changed =
    next.length !== target.roles.length ||
    next.some((id) => !target.roles.includes(id));
  const before = permissions(roles ?? [], target.roles);
  const after = permissions(roles ?? [], next);
  const added = after.filter((p) => !before.includes(p));
  const removed = before.filter((p) => !after.includes(p));
  const ready = roles && !blocked && next.length > 0 && changed;
  async function save() {
    if (!ready || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    try {
      await updateRoles(target, next, controller.signal);
      if (!controller.signal.aborted)
        onFinish({ text: "已更新账号 " + target.username + " 的角色。" });
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err instanceof AdminError && err.status === 401)
        void recheckSession();
      onFinish({
        error: true,
        text:
          err instanceof AdminError &&
          err.status >= 400 &&
          err.status < 500 &&
          err.status !== 408
            ? err.message
            : "操作结果未确认，请核对最新角色。",
      });
    }
  }
  return (
    <AdminDialog title="调整角色" busy={busy} onCancel={onCancel}>
      <div className={styles.form}>
        <div className={ui.account}>
          <strong>{target.displayName}</strong>
          <span>{target.username}</span>
        </div>
        {error || blocked ? (
          <div role="alert" className={styles.error}>
            {error || "该账号的现有角色超出你的授权范围，无法调整。"}
          </div>
        ) : !roles ? (
          <p role="status">正在加载角色…</p>
        ) : (
          <>
            <fieldset disabled={busy}>
              <RolePicker
                title="分配角色"
                roles={roles}
                selected={selected}
                onChange={setSelected}
              />
            </fieldset>
            {!next.length ? (
              <p className={styles.warning}>请至少保留一个角色。</p>
            ) : (
              <section className={ui.delta} aria-label="权限变化">
                <strong>
                  权限变化{" "}
                  <span>
                    {before.length} → {after.length} 项
                  </span>
                </strong>
                {!changed ? (
                  <p>选择角色后可查看权限变化。</p>
                ) : !added.length && !removed.length ? (
                  <p>角色组合发生变化，合并后的权限不变。</p>
                ) : (
                  <>
                    <Delta label="新增权限" items={added} />
                    <Delta label="移除权限" items={removed} />
                  </>
                )}
              </section>
            )}
            <p className={styles.hint}>
              {target.status === "disabled"
                ? "保存后账号仍保持停用，恢复后需重新登录。"
                : "保存后，该用户的现有会话将失效，需重新登录。"}
            </p>
          </>
        )}
        <footer>
          <button type="button" disabled={busy} onClick={onCancel}>
            取消
          </button>
          <button
            type="button"
            className={styles.primary}
            disabled={!ready || busy}
            onClick={() => void save()}
          >
            {busy ? "正在保存…" : "保存角色"}
          </button>
        </footer>
      </div>
    </AdminDialog>
  );
}
