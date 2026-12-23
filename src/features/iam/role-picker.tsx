import { useEffect, useState } from "react";
import { useAuth } from "@/providers/auth-provider";
import {
  AdminError,
  assignableRoles,
  roleLabels,
  type Role,
  type RoleDefinition,
} from "./admin-client";
import styles from "./users.module.css";

export function useRoleDirectory() {
  const { user, recheckSession } = useAuth();
  const [roles, setRoles] = useState<RoleDefinition[]>();
  const [error, setError] = useState("");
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
        setError(
          failure instanceof AdminError ? failure.message : "无法加载角色。",
        );
      });
    return () => controller.abort();
  }, [user, recheckSession]);
  return { roles, error };
}

export function RolePicker({
  title,
  roles,
  selected,
  onChange,
}: {
  title: string;
  roles: RoleDefinition[];
  selected: readonly string[];
  onChange: (next: Role[]) => void;
}) {
  return (
    <fieldset className={styles.roles}>
      <legend>
        {title} <span>可多选</span>
      </legend>
      {!roles.length && <p>暂无可分配的角色</p>}
      <div>
        {roles.map(({ id }) => (
          <label key={id}>
            <input
              type="checkbox"
              name="role"
              value={id}
              checked={selected.includes(id)}
              onChange={(e) =>
                onChange(
                  roles
                    .map((r) => r.id)
                    .filter((role) =>
                      role === id ? e.target.checked : selected.includes(role),
                    ),
                )
              }
            />
            {roleLabels[id]}
          </label>
        ))}
      </div>
      {selected.includes("admin") && (
        <p className={styles.warning}>
          管理员可管理用户和分配角色，请确认授权范围。
        </p>
      )}
    </fieldset>
  );
}
