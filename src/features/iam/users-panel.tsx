import { useEffect, useRef, useState } from "react";
import { Plus, RefreshCw, ChevronLeft, ChevronRight } from "lucide-react";
import { useAuth, usePermission } from "@/providers/auth-provider";
import {
  AdminError,
  listUsers,
  loginKey,
  pageSize,
  roleLabels,
  toggleStatus,
  type Account,
  type Role,
  type UsersPage,
} from "./admin-client";
import { AdminDialog } from "./admin-dialog";
import { EditRolesDialog } from "./roles-panel";
import { CreateUserDialog } from "./create-user-dialog";
import styles from "./users.module.css";

type Notice = { text: string; error?: boolean };
type View = { offset: number; check?: string };

export function UsersPanel() {
  const { user, identityGeneration } = useAuth();
  const { can } = usePermission();
  if (user?.authMode !== "database" || !can("user.manage")) return null;
  return <UserList key={identityGeneration} canAssign={can("role.assign")} />;
}

function UserList({ canAssign }: { canAssign: boolean }) {
  const { recheckSession } = useAuth();
  const [view, setView] = useState<View>({ offset: 0 });
  const [page, setPage] = useState<UsersPage & { offset: number }>();
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState<Notice>();
  const [unknown, setUnknown] = useState("");
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Account>();
  const [target, setTarget] = useState<Account>();
  const [busy, setBusy] = useState(false);
  const mutation = useRef<AbortController | null>(null);
  const action = target?.status === "active" ? "停用" : "恢复";

  useEffect(() => () => mutation.current?.abort(), []);
  function reload(offset = page?.offset ?? view.offset, check?: string) {
    setLoadError("");
    setPage(undefined);
    setView({ offset, check });
  }
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function read() {
      let offset = view.offset;
      let result = await listUsers(offset, signal);
      if (view.check) {
        // The API only supports paging. Reconcile an ambiguous write by reading, never by resending it.
        const key = loginKey(view.check);
        let match = result.users.find((row) => loginKey(row.username) === key);
        while (!signal.aborted && !match && result.hasMore) {
          offset += pageSize;
          result = await listUsers(offset, signal);
          match = result.users.find((row) => loginKey(row.username) === key);
        }
        if (signal.aborted) return;
        setNotice(
          match
            ? {
                text: "已找到账号 " + match.username + "，请核对其角色和状态。",
              }
            : {
                text:
                  "暂未查到账号 " + view.check + "，请核实后再决定是否创建。",
                error: true,
              },
        );
        setUnknown("");
      }
      if (!signal.aborted) setPage({ ...result, offset });
    }
    void read().catch((err: unknown) => {
      if (signal.aborted) return;
      if (err instanceof AdminError && err.status === 401)
        void recheckSession();
      setLoadError(
        err instanceof AdminError ? err.message : "读取用户列表失败。",
      );
    });
    return () => controller.abort();
  }, [view, recheckSession]);

  function created(username: string, ambiguous: boolean) {
    setCreating(false);
    if (ambiguous) {
      setUnknown(username);
      setNotice(undefined);
    } else {
      setNotice({ text: "已创建账号 " + username + "，首次登录需改密。" });
      reload();
    }
  }
  async function change() {
    if (!target || mutation.current) return;
    const controller = new AbortController();
    mutation.current = controller;
    setBusy(true);
    try {
      await toggleStatus(target, controller.signal);
      if (!controller.signal.aborted)
        setNotice({ text: "已" + action + "账号 " + target.username + "。" });
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err instanceof AdminError && err.status === 401)
        void recheckSession();
      setNotice({
        error: true,
        text:
          err instanceof AdminError && err.status > 0 && err.status < 500
            ? err.message
            : "操作结果未确认，请核对最新状态。",
      });
    } finally {
      mutation.current = null;
      if (!controller.signal.aborted) {
        setTarget(undefined);
        setBusy(false);
        reload();
      }
    }
  }

  const offset = page?.offset ?? view.offset;
  return (
    <div className={styles.panel}>
      <header className={styles.bar}>
        <h2>用户管理</h2>
        <div className={styles.actions}>
          <button
            className={styles.icon}
            type="button"
            aria-label="刷新列表"
            title="刷新列表"
            disabled={!page && !loadError}
            onClick={() => reload(offset)}
          >
            <RefreshCw size={15} />
          </button>
          {canAssign && (
            <button
              className={styles.primary}
              type="button"
              disabled={!!unknown}
              onClick={() => {
                setNotice(undefined);
                setCreating(true);
              }}
            >
              <Plus size={16} />
              新建用户
            </button>
          )}
        </div>
      </header>
      {notice && (
        <div
          role={notice.error ? "alert" : "status"}
          className={notice.error ? styles.error : styles.success}
        >
          {notice.text}
        </div>
      )}
      {unknown && (
        <div role="alert" className={styles.warning}>
          账号 {unknown} 的创建结果未确认，请先核对。{" "}
          <button
            type="button"
            disabled={!page && !loadError}
            onClick={() => reload(0, unknown)}
          >
            核对账号
          </button>
        </div>
      )}
      {loadError ? (
        <div role="alert" className={styles.error}>
          {loadError}{" "}
          <button type="button" onClick={() => reload(view.offset, view.check)}>
            重试
          </button>
        </div>
      ) : !page ? (
        <p role="status">正在读取用户列表…</p>
      ) : (
        <>
          <table
            className={
              canAssign ? styles.table + " " + styles.withRoles : styles.table
            }
            aria-label="用户列表"
          >
            <thead>
              <tr>
                <th>用户</th>
                <th>角色</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {page.users.map((row) => (
                <tr key={row.id}>
                  <td>
                    <strong>{row.displayName}</strong>
                    <small>{row.username}</small>
                  </td>
                  <td>
                    {row.roles.map((role) => (
                      <span className={styles.tag} key={role}>
                        {Object.hasOwn(roleLabels, role)
                          ? roleLabels[role as Role]
                          : role}
                      </span>
                    ))}
                  </td>
                  <td>
                    <span
                      className={
                        row.status === "active"
                          ? styles.active
                          : styles.disabled
                      }
                    >
                      {row.status === "active" ? "已启用" : "已停用"}
                    </span>
                    {row.mustChangePassword && (
                      <small className={styles.pending}>待改密</small>
                    )}
                  </td>
                  <td>
                    <div className={styles.rowActions}>
                      {canAssign && (
                        <button
                          type="button"
                          aria-label={"调整角色 " + row.username}
                          onClick={() => {
                            setNotice(undefined);
                            setEditing(row);
                          }}
                        >
                          调整角色
                        </button>
                      )}
                      <button
                        type="button"
                        aria-label={
                          (row.status === "active" ? "停用 " : "恢复 ") +
                          row.username
                        }
                        onClick={() => {
                          setNotice(undefined);
                          setTarget(row);
                        }}
                      >
                        {row.status === "active" ? "停用" : "恢复"}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!page.users.length && <p>暂无用户</p>}
          <div className={styles.paging}>
            <span>本页 {page.users.length} 人</span>
            <div className={styles.actions}>
              <button
                type="button"
                aria-label="上一页"
                className={styles.icon}
                disabled={offset === 0}
                onClick={() => reload(offset - pageSize)}
              >
                <ChevronLeft size={16} />
              </button>
              第 {offset / pageSize + 1} 页
              <button
                type="button"
                aria-label="下一页"
                className={styles.icon}
                disabled={!page.hasMore}
                onClick={() => reload(offset + pageSize)}
              >
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
        </>
      )}
      {canAssign && creating && (
        <CreateUserDialog
          onCancel={() => setCreating(false)}
          onResult={created}
        />
      )}
      {editing && canAssign && (
        <EditRolesDialog
          target={editing}
          onCancel={() => setEditing(undefined)}
          onFinish={(notice) => {
            setEditing(undefined);
            setNotice(notice);
            reload();
          }}
        />
      )}
      {target && (
        <AdminDialog
          title={action + "账号"}
          busy={busy}
          onCancel={() => setTarget(undefined)}
        >
          <div className={styles.confirm}>
            <strong>
              {target.displayName}（{target.username}）
            </strong>
            <p>
              {target.status === "active"
                ? "停用后，该用户的现有会话将失效，且无法重新登录。"
                : "恢复后，该用户可重新登录。已失效的会话不会恢复。"}
            </p>
          </div>
          <footer>
            <button
              type="button"
              disabled={busy}
              onClick={() => setTarget(undefined)}
            >
              取消
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void change()}
              className={
                target.status === "active" ? styles.danger : styles.primary
              }
            >
              {busy ? "处理中…" : "确认" + action}
            </button>
          </footer>
        </AdminDialog>
      )}
    </div>
  );
}
