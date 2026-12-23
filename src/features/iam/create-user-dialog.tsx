import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { X } from "lucide-react";
import {
  AdminError,
  assignableRoles,
  createUser,
  loginKey,
  roleLabels,
  validLabel,
  type Role,
} from "./admin-client";
import { useAuth } from "@/providers/auth-provider";
import styles from "./users.module.css";

export function AdminDialog({
  title,
  children,
  onCancel,
  busy,
}: {
  title: string;
  children: ReactNode;
  onCancel: () => void;
  busy: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={styles.modal}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
    >
      <header className={styles.bar}>
        <h3>{title}</h3>
        <button
          type="button"
          className={styles.icon}
          aria-label="关闭"
          onClick={onCancel}
          disabled={busy}
        >
          <X size={18} />
        </button>
      </header>
      {children}
    </dialog>
  );
}

type Props = {
  onCancel: () => void;
  onResult: (username: string, unknown: boolean) => void;
};
export function CreateUserDialog({ onCancel, onResult }: Props) {
  const { user, recheckSession } = useAuth();
  const [roles, setRoles] = useState<Role[]>();
  const [admin, setAdmin] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    assignableRoles(user?.capabilities ?? [], signal)
      .then((items) => {
        if (!signal.aborted) setRoles(items);
      })
      .catch((failure: unknown) => {
        if (signal.aborted) return;
        if (failure instanceof AdminError && failure.status === 401)
          void recheckSession();
        setRoles([]);
        setError(
          failure instanceof AdminError ? failure.message : "无法加载角色。",
        );
      });
    return () => {
      controller.abort();
      pending.current?.abort();
    };
  }, [user, recheckSession]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || !roles?.length) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const username = String(fields.get("username") ?? "");
    const displayName = String(fields.get("displayName") ?? "");
    const password = form.elements.namedItem(
      "temporaryPassword",
    ) as HTMLInputElement;
    const temporaryPassword = password.value;
    const selected = roles.filter((role) =>
      fields.getAll("role").includes(role),
    );
    if (
      !validLabel(username) ||
      !validLabel(loginKey(username)) ||
      !validLabel(displayName)
    )
      return setError(
        "请填写用户名和显示名称，不能带首尾空格或控制字符，最多 256 个字符。",
      );
    if (!selected.length) return setError("请至少选择一个初始角色。");
    if (
      !temporaryPassword.trim() ||
      Array.from(temporaryPassword).length < 15 ||
      temporaryPassword.length > 4096 ||
      /\p{Cc}/u.test(temporaryPassword)
    )
      return setError("临时密码至少 15 个字符，不能全为空格或含控制字符。");
    password.value = "";
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError("");
    try {
      const { user: created } = await createUser(
        { username, displayName, roles: selected, temporaryPassword },
        controller.signal,
      );
      if (!controller.signal.aborted)
        onResult(username, loginKey(created.username) !== loginKey(username));
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (
        !(failure instanceof AdminError) ||
        failure.status === 0 ||
        failure.status >= 500 ||
        failure.status === 408
      ) {
        onResult(username, true);
        return;
      }
      if (failure.status === 401) void recheckSession();
      setError(failure.message);
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return (
    <AdminDialog title="新建用户" onCancel={onCancel} busy={busy}>
      <form onSubmit={submit} autoComplete="off" className={styles.form}>
        <fieldset disabled={busy}>
          <div className={styles.fields}>
            <label>
              用户名
              <input
                required
                name="username"
                maxLength={256}
                placeholder="用于登录"
                autoComplete="off"
              />
            </label>
            <label>
              显示名称
              <input
                required
                name="displayName"
                maxLength={256}
                placeholder="例如 张明"
              />
            </label>
          </div>
          <fieldset className={styles.roles}>
            <legend>
              初始角色 <span>可多选</span>
            </legend>
            {!roles ? (
              <p>正在加载角色…</p>
            ) : roles.length === 0 && !error ? (
              <p>暂无可分配的角色</p>
            ) : null}
            <div>
              {roles?.map((role) => (
                <label key={role}>
                  <input
                    type="checkbox"
                    name="role"
                    value={role}
                    defaultChecked={role === "member"}
                    onChange={
                      role === "admin"
                        ? (e) => setAdmin(e.target.checked)
                        : undefined
                    }
                  />
                  {roleLabels[role]}
                </label>
              ))}
            </div>
            {admin && (
              <p className={styles.warning}>
                管理员可管理用户和分配角色，请确认授权范围。
              </p>
            )}
          </fieldset>
          <label>
            临时密码
            <input
              required
              name="temporaryPassword"
              type="password"
              placeholder="至少 15 个字符"
              maxLength={4096}
              autoComplete="new-password"
            />
          </label>
          <p className={styles.hint}>
            请通过安全渠道单独交付临时密码。用户首次登录后需改密。
          </p>
        </fieldset>
        {error && (
          <div className={styles.error} role="alert">
            {error}
          </div>
        )}
        <footer>
          <button type="button" disabled={busy} onClick={onCancel}>
            取消
          </button>
          <button
            type="submit"
            className={styles.primary}
            disabled={busy || !roles?.length}
          >
            {busy ? "正在创建…" : "创建用户"}
          </button>
        </footer>
      </form>
    </AdminDialog>
  );
}
